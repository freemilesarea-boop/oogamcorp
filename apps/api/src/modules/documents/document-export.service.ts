import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { strToU8, zipSync, type Zippable } from 'fflate';
import { AuditService } from '../../common/audit/audit.service';
import type { AuthContext } from '../../common/auth/auth.types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import { EntityAccessService } from '../access/entity-access.service';
import { inlineSyncedBlocks } from './synced-blocks';
import { DocumentAccessService } from './document-access.service';
import { collectFileIds, renderHtml, renderMarkdown, standaloneHtml, type RenderOptions } from './page-render';

type Meta = { ip?: string; userAgent?: string };

/** zip 에 넣는 첨부 총량 한도 (서버리스 응답 크기 한도 ≈ 4.5MB 를 넘지 않게). 넘는 파일은 링크로 남긴다 */
const MAX_ASSET_BYTES = 3 * 1024 * 1024;
/** 한 번에 내보낼 수 있는 문서 수 */
const MAX_EXPORT_PAGES = 200;
const BLOCKED_SCAN = new Set(['PENDING', 'ERROR', 'INFECTED']);

export interface ExportResult {
  filename: string;
  contentType: string;
  body: Buffer;
}

/** 파일 이름에 쓸 수 없는 문자 제거 */
export function safeName(s: string, fallback = '제목 없음'): string {
  // eslint-disable-next-line no-control-regex
  const v = (s || fallback).replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return v || fallback;
}

/**
 * 문서 내보내기 — Markdown(.md) / HTML(.html) / 하위 문서 포함 zip(.md + .html + assets/).
 * PDF 는 웹의 인쇄 전용 화면(/admin/docs/:id/print, 브라우저 인쇄 → PDF 저장)이 print() 결과를 쓴다.
 * 권한: 열람 가능한 문서만 (하위 문서도 각각 확인), 첨부는 파일 열람 권한까지 확인. 모든 내보내기는 감사 로그에 남는다.
 */
@Injectable()
export class DocumentExportService {
  private readonly logger = new Logger(DocumentExportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly docAccess: DocumentAccessService,
    private readonly entityAccess: EntityAccessService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  /** 단일 파일(md/html)에서 내부 파일은 로그인 후 열리는 원래 주소(절대 경로)로 둔다 */
  private linkOpts(): RenderOptions {
    return { fileUrl: (id) => `/api/v1/files/${id}/download` };
  }

  async export(auth: AuthContext, pageId: string, format: 'md' | 'html' | 'zip', subpages: boolean, meta: Meta): Promise<ExportResult> {
    const { page: raw } = await this.docAccess.require(auth, pageId, 'view');
    const page = { ...raw, content: await inlineSyncedBlocks(this.prisma, auth.organizationId, raw.content) };
    const base = safeName(page.title);
    if (format === 'md') {
      const md = `# ${page.icon ? `${page.icon} ` : ''}${page.title || '제목 없음'}\n\n${renderMarkdown(page.content, this.linkOpts())}`;
      await this.log(auth, pageId, format, 1, 0, meta);
      return { filename: `${base}.md`, contentType: 'text/markdown; charset=utf-8', body: Buffer.from(md, 'utf8') };
    }
    if (format === 'html') {
      const html = standaloneHtml(page.title, renderHtml(page.content, this.linkOpts()), { icon: page.icon });
      await this.log(auth, pageId, format, 1, 0, meta);
      return { filename: `${base}.html`, contentType: 'text/html; charset=utf-8', body: Buffer.from(html, 'utf8') };
    }
    return this.zip(auth, page.id, subpages, meta);
  }

  private async zip(auth: AuthContext, rootId: string, subpages: boolean, meta: Meta): Promise<ExportResult> {
    const { pages, level } = await this.docAccess.accessMap(auth);
    const ids = [rootId, ...(subpages ? DocumentAccessService.descendants(pages, rootId, (p) => !p.deletedAt && !p.isTemplate && !!level(p.id)) : [])];
    if (ids.length > MAX_EXPORT_PAGES) throw new BadRequestException(`한 번에 최대 ${MAX_EXPORT_PAGES}개 문서까지 내보낼 수 있습니다.`);
    const rows = await Promise.all((await this.prisma.page.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, icon: true, content: true, parentId: true } }))
      .map(async (r) => ({ ...r, content: await inlineSyncedBlocks(this.prisma, auth.organizationId, r.content) })));
    const byId = new Map(rows.map((r) => [r.id, r]));
    // 파일 이름 (같은 제목은 번호를 붙여 구분)
    const names = new Map<string, string>();
    const used = new Set<string>();
    for (const id of ids) {
      const p = byId.get(id);
      if (!p) continue;
      let n = safeName(p.title);
      for (let i = 2; used.has(n.toLowerCase()); i++) n = `${safeName(p.title)} (${i})`;
      used.add(n.toLowerCase());
      names.set(id, n);
    }

    // 첨부: 열람 가능한 파일만, 총량 한도 안에서 assets/ 로
    const fileIds = [...new Set(rows.flatMap((r) => collectFileIds(r.content)))];
    const assets = new Map<string, string>();
    const files: Zippable = {};
    let total = 0;
    let skipped = 0;
    if (fileIds.length && auth.permissions.has('files.read')) {
      const fileRows = await this.prisma.file.findMany({ where: { id: { in: fileIds }, organizationId: auth.organizationId, deletedAt: null } });
      for (const f of fileRows) {
        if (BLOCKED_SCAN.has(f.scanStatus)) continue;
        const viewable = f.uploadedById === auth.userId || (!!f.targetType && !!f.targetId && (await this.entityAccess.can(auth, f.targetType, f.targetId, 'view')));
        if (!viewable) continue;
        if (total + f.size > MAX_ASSET_BYTES) {
          skipped += 1;
          continue;
        }
        try {
          const chunks: Buffer[] = [];
          for await (const c of await this.storage.getStream(f.storageKey)) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
          const buf = Buffer.concat(chunks);
          total += buf.length;
          const path = `assets/${f.id.slice(0, 8)}-${safeName(f.originalName, 'file')}`;
          files[path] = new Uint8Array(buf);
          assets.set(f.id, path);
        } catch (e) {
          this.logger.warn(`내보내기 첨부 읽기 실패 ${f.id}: ${(e as Error).message}`);
        }
      }
    }
    const opts = (ext: 'md' | 'html'): RenderOptions => ({
      fileUrl: (id) => (assets.has(id) ? encodeURI(assets.get(id)!) : `/api/v1/files/${id}/download`),
      pageHref: (id) => (names.has(id) ? encodeURI(`${names.get(id)!}.${ext}`) : null),
    });
    for (const id of ids) {
      const p = byId.get(id);
      if (!p) continue;
      const n = names.get(id)!;
      files[`${n}.md`] = strToU8(`# ${p.icon ? `${p.icon} ` : ''}${p.title || '제목 없음'}\n\n${renderMarkdown(p.content, opts('md'))}${childList(ids, byId, names, id, 'md')}`);
      files[`${n}.html`] = strToU8(standaloneHtml(p.title, renderHtml(p.content, opts('html')) + childList(ids, byId, names, id, 'html'), { icon: p.icon }));
    }
    if (skipped) files['README.txt'] = strToU8(`용량 한도(${MAX_ASSET_BYTES / 1024 / 1024}MB)를 넘어 ${skipped}개 첨부는 zip 에 넣지 않고 원래 주소 링크로 남겼습니다. 로그인한 상태에서 열 수 있습니다.\n`);
    const root = byId.get(rootId)!;
    const body = Buffer.from(zipSync({ [safeName(root.title)]: files }, { level: 6 }));
    await this.log(auth, rootId, 'zip', ids.length, assets.size, meta);
    return { filename: `${safeName(root.title)}.zip`, contentType: 'application/zip', body };
  }

  /** 인쇄(PDF 저장) 화면용 HTML — 로그인한 사용자 화면이라 내부 파일은 원래 주소 그대로 */
  async print(auth: AuthContext, pageId: string, meta: Meta) {
    const { page } = await this.docAccess.require(auth, pageId, 'view');
    const [updatedBy] = page.updatedById ? await this.prisma.user.findMany({ where: { id: page.updatedById }, select: { id: true, name: true } }) : [];
    await this.log(auth, pageId, 'pdf', 1, 0, meta);
    return {
      id: page.id,
      title: page.title || '제목 없음',
      icon: page.icon,
      coverUrl: page.coverUrl,
      html: renderHtml(await inlineSyncedBlocks(this.prisma, auth.organizationId, page.content), { fileUrl: (id) => `/api/v1/files/${id}/download` }),
      fullWidth: page.fullWidth,
      smallText: page.smallText,
      updatedAt: page.updatedAt,
      updatedBy: updatedBy ?? null,
    };
  }

  private log(auth: AuthContext, pageId: string, format: string, pages: number, assets: number, meta: Meta) {
    return this.audit.forUser(auth, 'page.exported', { entityType: 'page', entityId: pageId, metadata: { format, pages, assets }, ...meta });
  }
}

function childList(ids: string[], byId: Map<string, { id: string; title: string; icon: string | null; parentId: string | null }>, names: Map<string, string>, parentId: string, ext: 'md' | 'html'): string {
  const kids = ids.filter((id) => byId.get(id)?.parentId === parentId);
  if (!kids.length) return '';
  if (ext === 'md') return `\n## 하위 문서\n\n${kids.map((id) => `- [${byId.get(id)!.title || '제목 없음'}](${encodeURI(`${names.get(id)}.md`)})`).join('\n')}\n`;
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  return `<h2>하위 문서</h2><ul>${kids.map((id) => `<li><a href="${esc(encodeURI(`${names.get(id)}.html`))}">${esc(byId.get(id)!.title || '제목 없음')}</a></li>`).join('')}</ul>`;
}
