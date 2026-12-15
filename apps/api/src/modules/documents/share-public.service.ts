import { HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PageShareLink } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Readable } from 'node:stream';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import { loadConfig } from '../../config/configuration';
import { dummyHash, verifyPassword } from '../auth/password';
import { DocumentAccessService, PAGE_LITE_SELECT, type PageLite } from './document-access.service';
import { linkActive } from './document-public-link.service';
import { collectFileIds, internalFileId, plainExcerpt, renderHtml } from './page-render';
import { inlineSyncedBlocks } from './synced-blocks';

export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{20,100}$/;
/** 비밀번호 확인 후 발급하는 열람 증명 유효 시간 */
export const SHARE_ACCESS_TTL_S = 12 * 60 * 60;
/** 공개 보기에 넣는 파일 서명 URL 유효 시간 (1시간 단위로 맞춰 브라우저 캐시가 재사용되게) */
const FILE_URL_TTL_S = 60 * 60;
const BLOCKED_SCAN = new Set(['PENDING', 'ERROR', 'INFECTED']);

const notFound = () => new NotFoundException('페이지를 찾을 수 없거나 공개가 중지되었습니다.');

function sign(purpose: string, data: string): string {
  return createHmac('sha256', loadConfig().encryptionKey).update(`${purpose}:${data}`).digest('base64url');
}
function safeEq(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * 공개 웹 공유 보기 (인증 없음).
 * - 토큰 → 링크(취소·만료 확인) → 문서(삭제 확인) → 비밀번호(있으면 열람 증명 확인) → 저장된 본문을 HTML 로 렌더링.
 * - 공동 편집 연결·내부 API 는 전혀 쓰지 않는다. 응답에는 제목·아이콘·커버·본문 HTML·하위 문서 목록만 담는다
 *   (작성자·워크스페이스·권한·댓글 등 내부 정보 없음).
 * - 내부 파일(이미지·첨부)은 링크·파일별 서명 URL(/api/v1/share/:token/files/:id?e&s)로만 내려준다.
 */
@Injectable()
export class SharePublicService {
  private readonly logger = new Logger(SharePublicService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  private async link(token: string): Promise<PageShareLink> {
    if (!SHARE_TOKEN_RE.test(token)) throw notFound();
    const l = await this.prisma.pageShareLink.findUnique({ where: { token } });
    if (!l || !linkActive(l)) throw notFound();
    return l;
  }

  /** 열람 증명: `${만료(초)}.${서명}` — 비밀번호를 바꾸면 기존 증명은 무효 */
  issueAccess(l: PageShareLink): { access: string; maxAge: number } {
    const exp = Math.floor(Date.now() / 1000) + SHARE_ACCESS_TTL_S;
    return { access: `${exp}.${sign('share-access', `${l.id}:${l.passwordHash ?? ''}:${exp}`)}`, maxAge: SHARE_ACCESS_TTL_S };
  }

  private accessValid(l: PageShareLink, access: string | undefined): boolean {
    if (!l.passwordHash) return true;
    if (!access) return false;
    const [expS, sig] = access.split('.');
    const exp = Number(expS);
    if (!Number.isInteger(exp) || exp * 1000 < Date.now() || !sig) return false;
    return safeEq(sig, sign('share-access', `${l.id}:${l.passwordHash}:${exp}`));
  }

  async unlock(token: string, password: string) {
    const l = await this.link(token);
    if (!l.passwordHash) return { ...this.issueAccess(l), token: l.token };
    const ok = await verifyPassword(l.passwordHash, password);
    if (!ok) {
      await dummyHash();
      throw new HttpException({ statusCode: 401, message: '비밀번호가 올바르지 않습니다.' }, HttpStatus.UNAUTHORIZED);
    }
    return { ...this.issueAccess(l), token: l.token };
  }

  /** 링크로 볼 수 있는 문서 집합: 루트 + (하위 포함 시) 워크스페이스 공개 범위의 하위 문서 */
  private async scope(l: PageShareLink): Promise<{ root: PageLite; pages: Map<string, PageLite>; ids: Set<string> }> {
    const root = await this.prisma.page.findFirst({ where: { id: l.pageId, organizationId: l.organizationId, deletedAt: null }, select: PAGE_LITE_SELECT });
    if (!root || root.isTemplate) throw notFound();
    const ids = new Set<string>([root.id]);
    const pages = new Map<string, PageLite>([[root.id, root as PageLite]]);
    if (l.includeSubpages) {
      const all = await this.prisma.page.findMany({ where: { organizationId: l.organizationId, workspaceId: root.workspaceId, deletedAt: null }, select: PAGE_LITE_SELECT });
      for (const p of all) pages.set(p.id, p as PageLite);
      // 비공개·제한된 하위 문서(와 그 아래)는 공개하지 않는다
      for (const id of DocumentAccessService.descendants(pages, root.id, (p) => !p.deletedAt && !p.isTemplate && p.visibility === 'WORKSPACE')) ids.add(id);
    }
    return { root: root as PageLite, pages, ids };
  }

  private fileUrl(l: PageShareLink, fileId: string): string {
    const exp = (Math.floor(Date.now() / 1000 / FILE_URL_TTL_S) + 2) * FILE_URL_TTL_S;
    return `/api/v1/share/${l.token}/files/${fileId}?e=${exp}&s=${sign('share-file', `${l.id}:${fileId}:${exp}`)}`;
  }

  async view(token: string, pageId: string | undefined, access: string | undefined) {
    const l = await this.link(token);
    if (!this.accessValid(l, access)) {
      throw new HttpException({ statusCode: 401, requiresPassword: true, message: '비밀번호가 필요한 페이지입니다.' }, HttpStatus.UNAUTHORIZED);
    }
    const { root, pages, ids } = await this.scope(l);
    const targetId = pageId ?? root.id;
    if (!ids.has(targetId)) throw notFound();
    const page = await this.prisma.page.findUniqueOrThrow({
      where: { id: targetId },
      select: { id: true, title: true, icon: true, coverUrl: true, content: true, fullWidth: true, smallText: true, updatedAt: true, parentId: true },
    });
    const pageHref = (id: string) => (ids.has(id) ? (id === root.id ? `/s/${l.token}` : `/s/${l.token}/${id}`) : null);
    const html = renderHtml(await inlineSyncedBlocks(this.prisma, l.organizationId, page.content), { fileUrl: (fid) => this.fileUrl(l, fid), pageHref });
    const coverFile = internalFileId(page.coverUrl);
    const coverUrl = coverFile ? this.fileUrl(l, coverFile) : page.coverUrl && /^https:/i.test(page.coverUrl) ? page.coverUrl : null;
    // 같은 링크로 볼 수 있는 하위 문서 (탐색용)
    const children = [...ids]
      .map((id) => pages.get(id)!)
      .filter((p) => p.parentId === targetId)
      .sort((a, b) => a.position - b.position)
      .map((p) => ({ id: p.id, title: p.title || '제목 없음', icon: p.icon, href: pageHref(p.id)! }));
    const breadcrumbs: { title: string; icon: string | null; href: string }[] = [];
    let cur = targetId === root.id ? null : page.parentId;
    for (let i = 0; cur && i < 20; i++) {
      const p = pages.get(cur);
      if (!p || !ids.has(cur)) break;
      breadcrumbs.unshift({ title: p.title || '제목 없음', icon: p.icon, href: pageHref(p.id)! });
      cur = p.parentId;
    }
    // 조회 수 (updatedAt 갱신은 무시해도 되는 메타 정보)
    await this.prisma.pageShareLink.update({ where: { id: l.id }, data: { viewCount: { increment: 1 }, lastViewedAt: new Date() } }).catch(() => undefined);
    return {
      title: page.title || '제목 없음',
      icon: page.icon,
      coverUrl,
      html,
      description: plainExcerpt(page.content),
      fullWidth: page.fullWidth,
      smallText: page.smallText,
      updatedAt: page.updatedAt,
      isRoot: targetId === root.id,
      root: { title: root.title || '제목 없음', icon: root.icon, href: `/s/${l.token}` },
      breadcrumbs,
      children,
    };
  }

  /** 공개 보기의 파일: 서명·만료·링크 유효·문서 참조 여부 확인 후 스트리밍 */
  async file(token: string, fileId: string, e: string | undefined, s: string | undefined): Promise<{ file: { mime: string; size: number; name: string }; stream: Readable }> {
    const l = await this.link(token);
    const exp = Number(e);
    if (!s || !Number.isInteger(exp) || exp * 1000 < Date.now() || !safeEq(s, sign('share-file', `${l.id}:${fileId}:${exp}`))) throw notFound();
    const f = await this.prisma.file.findFirst({ where: { id: fileId, organizationId: l.organizationId, deletedAt: null } });
    if (!f || BLOCKED_SCAN.has(f.scanStatus)) throw notFound();
    // 지금도 공개 범위 문서가 이 파일을 참조하는지 (본문에서 지운 파일은 더 이상 내려주지 않음)
    const { ids } = await this.scope(l);
    const rows = await this.prisma.page.findMany({ where: { id: { in: [...ids] } }, select: { content: true, coverUrl: true } });
    const referenced = rows.some((r) => internalFileId(r.coverUrl) === fileId || collectFileIds(r.content).includes(fileId));
    if (!referenced) throw notFound();
    try {
      return { file: { mime: f.detectedMime ?? f.mimeType, size: f.size, name: f.originalName }, stream: await this.storage.getStream(f.storageKey) };
    } catch (err) {
      this.logger.error(`공개 파일 읽기 실패 ${f.id}: ${(err as Error).message}`);
      throw notFound();
    }
  }
}
