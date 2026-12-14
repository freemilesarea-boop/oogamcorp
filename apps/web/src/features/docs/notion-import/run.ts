import { getSchema } from '@tiptap/react';
import type { Schema } from '@tiptap/pm/model';
import { api, ApiError, apiGet, apiPatch, apiPost, apiPut } from '@/lib/api';
import { buildExtensions } from '../extensions';
import type { JSONNode } from '../extensions/markdown';
import { fileUrl, guessMime } from '../media/file-types';
import { uploadDirect, UploadAbortedError, type MediaFile } from '../media/upload-client';
import { convertDom, localRefs, pageDom, type DbRefTarget, type PageRefTarget, type RefTarget } from './convert';
import { cleanCell, serverRows, toCsv, type ColumnPlan } from './csv';
import { baseName, dirName, resolveHref, stripExt } from './paths';
import type { ImportPlan, PlanDatabase, PlanFile, PlanPage, PlanRowPage } from './plan';

/**
 * 가져오기 실행 — 모두 기존 API 로 저장한다 (권한 검사는 서버 그대로).
 * 1) 문서 만들기(트리) → 2) 데이터베이스·속성·행 → 3) 문서 본문(첨부 업로드 + 링크 변환) → 4) 행 본문 페이지.
 * 모든 대상의 ID 를 먼저 만든 뒤 본문을 변환하므로 페이지 사이 링크가 새 오감 페이지를 가리킨다.
 */

export type ImportPhase = 'pages' | 'databases' | 'content' | 'rowPages' | 'done';
export const PHASE_LABEL: Record<ImportPhase, string> = { pages: '문서 만드는 중', databases: '데이터베이스 만드는 중', content: '본문·첨부 파일 옮기는 중', rowPages: '데이터베이스 항목 본문 옮기는 중', done: '마무리' };

export interface ImportProgress {
  phase: ImportPhase;
  done: number;
  total: number;
  current: string;
  files: { done: number; total: number; bytes: number; totalBytes: number };
}

export interface ImportResult {
  pages: { id: string; title: string }[];
  databases: { id: string; title: string; imported: number; failedRows: number; rowPages: number }[];
  files: { uploaded: number; failed: number };
  failures: { item: string; reason: string }[];
  warnings: { item: string; reason: string }[];
  cancelled: boolean;
}

/** 서버 호출 (테스트에서 가짜로 바꿔 끼운다) */
export interface ImportApi {
  createPage(body: { title: string; parentId?: string; icon?: string }): Promise<{ id: string; version: number }>;
  saveContent(id: string, content: JSONNode, baseVersion: number): Promise<unknown>;
  updatePage(id: string, body: { icon?: string; coverUrl?: string }): Promise<unknown>;
  pageVersion(id: string): Promise<number>;
  createDatabase(body: { name: string; parentPageId?: string; isInline?: boolean; description?: string }): Promise<{ id: string }>;
  createProperty(dbId: string, body: { name: string; type: string; config?: Record<string, unknown> }): Promise<unknown>;
  importCsv(dbId: string, csv: string): Promise<{ imported: number; failedRows: number; errors?: { row: number; column?: string; message: string }[] }>;
  /** 행 ID + 제목 (위치 순서) */
  rowTitles(dbId: string): Promise<{ id: string; title: string }[]>;
  ensureRowPage(dbId: string, rowId: string): Promise<{ pageId: string | null; created?: boolean }>;
  upload(file: Blob & { name: string }, pageId: string, signal: AbortSignal, onProgress: (n: number) => void): Promise<MediaFile>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 요청 한도 초과(429)·일시 장애(503)는 잠시 기다렸다 다시 (서버가 처리하지 않은 요청만) */
export async function withRetry<T>(fn: () => Promise<T>, tries = 6, baseMs = 2000): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (attempt >= tries - 1 || (status !== 429 && status !== 503)) throw e;
      await sleep(Math.min(30_000, baseMs * 2 ** attempt));
    }
  }
}

const csvForm = (csv: string) => {
  const form = new FormData();
  form.append('file', new Blob([csv], { type: 'text/csv' }), 'import.csv');
  form.append('createMissing', 'true');
  return form;
};

export const httpImportApi: ImportApi = {
  createPage: (body) => withRetry(() => apiPost('/documents', body)),
  saveContent: (id, content, baseVersion) => withRetry(() => apiPut(`/documents/${id}/content`, { content, baseVersion })),
  updatePage: (id, body) => withRetry(() => apiPatch(`/documents/${id}`, body)),
  pageVersion: async (id) => (await withRetry(() => apiGet<{ version: number }>(`/documents/${id}`))).version,
  createDatabase: (body) => withRetry(() => apiPost('/databases', body)),
  createProperty: (dbId, body) => withRetry(() => apiPost(`/databases/${dbId}/properties`, body)),
  // 멀티파트로 보낸다 (JSON 본문 한도보다 크게, 서버리스 요청 한도 4.5MB 아래로 나눠서)
  importCsv: (dbId, csv) => withRetry(() => api(`/databases/${dbId}/import`, { method: 'POST', body: csvForm(csv) })),
  rowTitles: async (dbId) => {
    const db = await withRetry(() => apiGet<{ properties: { id: string; type: string }[] }>(`/databases/${dbId}`));
    const title = db.properties.find((p) => p.type === 'TITLE')?.id;
    const out: { id: string; title: string }[] = [];
    for (let page = 1; ; page++) {
      const r = await withRetry(() => apiGet<{ items: { id: string; cells: Record<string, unknown> }[]; totalPages: number }>(`/databases/${dbId}/rows`, { page, pageSize: 500 }));
      for (const row of r.items) out.push({ id: row.id, title: title ? String(row.cells[title] ?? '') : '' });
      if (page >= r.totalPages) break;
    }
    return out;
  },
  ensureRowPage: (dbId, rowId) => withRetry(() => apiPost(`/databases/${dbId}/rows/${rowId}/page`, {})),
  upload: (file, pageId, signal, onProgress) => uploadDirect(file as File, { target: { targetType: 'PAGE', targetId: pageId }, signal, onProgress: (n) => onProgress(n) }),
};

/** 문서 본문 한 번 저장 크기 (서버리스 JSON 본문 한도 1MB 아래). 넘으면 이어지는 문서로 나눈다 */
export const MAX_DOC_BYTES = 900_000;
/** CSV 가져오기 한 번에 보낼 크기(바이트)·행 수 (서버 5MB·서버리스 요청 4.5MB 한도 아래) */
const CSV_CHUNK_BYTES = 2_000_000;
const CSV_CHUNK_ROWS = 2000;
const PAGE_CONCURRENCY = 3;
/** 동시에 올리는 첨부 파일 수 (전체) */
const UPLOAD_CONCURRENCY = 3;

let schemaCache: Schema | null = null;
function schema(): Schema {
  if (!schemaCache) schemaCache = getSchema(buildExtensions());
  return schemaCache;
}

function plainText(n: JSONNode): string {
  if (n.type === 'text') return n.text ?? '';
  return (n.content ?? []).map(plainText).join(n.type === 'paragraph' || n.type === 'tableRow' ? ' ' : '\n');
}

/** 편집기 스키마 검사 — 맞지 않는 최상위 블록은 글자만 남긴 문단으로 (저장·동시 편집이 깨지지 않게) */
export function validateDoc(doc: JSONNode, s: Schema = schema()): { doc: JSONNode; fixed: number } {
  let fixed = 0;
  const content = (doc.content ?? []).map((b) => {
    try {
      s.nodeFromJSON(b).check();
      return b;
    } catch {
      fixed += 1;
      const text = plainText(b).trim();
      return text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' };
    }
  });
  return { doc: { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }, fixed };
}

/** 동시 실행 n개로 순서대로 처리 (취소 시 중단) */
async function pool<T>(items: T[], n: number, signal: AbortSignal, fn: (item: T) => Promise<void>) {
  let i = 0;
  const worker = async () => {
    while (i < items.length && !signal.aborted) {
      const item = items[i++];
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

/** 동시 실행 상한 (전체 업로드 수 제한) */
function semaphore(n: number) {
  let running = 0;
  const waiters: (() => void)[] = [];
  return async <T,>(fn: () => Promise<T>): Promise<T> => {
    if (running >= n) await new Promise<void>((r) => waiters.push(r));
    running += 1;
    try {
      return await fn();
    } finally {
      running -= 1;
      waiters.shift()?.();
    }
  };
}

/** 최상위 블록을 크기 한도로 나눈다 (큰 노션 페이지 → 이어지는 문서) */
export function splitBlocks(blocks: JSONNode[], limit = MAX_DOC_BYTES): JSONNode[][] {
  const groups: JSONNode[][] = [[]];
  let size = 0;
  for (const b of blocks) {
    const n = utf8Len(JSON.stringify(b)) + 1;
    if (n > limit) throw new Error('블록 하나가 너무 큽니다 (표·코드가 매우 큼). 노션에서 나눈 뒤 다시 가져오세요.');
    if (size + n > limit && groups[groups.length - 1].length) {
      groups.push([]);
      size = 0;
    }
    groups[groups.length - 1].push(b);
    size += n;
  }
  return groups;
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

const textEncoder = new TextEncoder();
const utf8Len = (s: string) => textEncoder.encode(s).length;

/** 서버 CSV 로 보낼 묶음 (헤더 반복) */
export function csvChunks(rows: string[][]): string[] {
  const [header, ...body] = rows;
  const out: string[] = [];
  let cur: string[][] = [];
  let size = 0;
  const headerCsv = toCsv([header]);
  for (const r of body) {
    const line = toCsv([r]);
    if (cur.length && (cur.length >= CSV_CHUNK_ROWS || size + utf8Len(line) > CSV_CHUNK_BYTES)) {
      out.push(`${headerCsv}\r\n${toCsv(cur)}`);
      cur = [];
      size = 0;
    }
    cur.push(r);
    size += utf8Len(line) + 2;
  }
  if (cur.length) out.push(`${headerCsv}\r\n${toCsv(cur)}`);
  return out;
}

function propertyConfig(c: ColumnPlan): Record<string, unknown> | undefined {
  if (!c.config) return undefined;
  if (c.type === 'SELECT' || c.type === 'MULTI_SELECT' || c.type === 'STATUS') return { options: c.config.options };
  if (c.type === 'NUMBER') return { format: c.config.format ?? 'number' };
  if (c.type === 'DATE') return { includeTime: !!c.config.includeTime };
  return undefined;
}

export async function runImport(
  plan: ImportPlan,
  opts: { parentId?: string; signal?: AbortSignal; api?: ImportApi },
  onProgress: (p: ImportProgress) => void,
): Promise<ImportResult> {
  const http = opts.api ?? httpImportApi;
  const signal = opts.signal ?? new AbortController().signal;
  const result: ImportResult = { pages: [], databases: [], files: { uploaded: 0, failed: 0 }, failures: [], warnings: [], cancelled: false };
  const total = (plan.pages.length + plan.rowPages.length) * 2 + plan.databases.length;
  const prog: ImportProgress = { phase: 'pages', done: 0, total, current: '', files: { done: 0, total: 0, bytes: 0, totalBytes: 0 } };
  const emit = (patch: Partial<ImportProgress> = {}) => {
    Object.assign(prog, patch);
    onProgress({ ...prog, files: { ...prog.files } });
  };

  const pageIds = new Map<string, { id: string; version: number; title: string; icon?: string }>();
  const dbIds = new Map<string, { id: string; title: string; db: PlanDatabase }>();
  const notionIds = new Map<string, PageRefTarget | DbRefTarget>();

  // ── 1) 문서 (부모 먼저: 깊이별로 묶어 같은 깊이는 동시에) ──
  emit({ phase: 'pages' });
  const byDepth = new Map<number, PlanPage[]>();
  for (const p of plan.pages) {
    let depth = 0;
    for (let k = p.parentKey; k; k = plan.pages.find((x) => x.key === k)?.parentKey ?? null) depth++;
    byDepth.set(depth, [...(byDepth.get(depth) ?? []), p]);
  }
  for (const depth of [...byDepth.keys()].sort((a, b) => a - b)) {
    await pool(byDepth.get(depth)!, PAGE_CONCURRENCY, signal, async (p) => {
      emit({ current: p.title });
      const parentId = p.parentKey ? pageIds.get(p.parentKey)?.id : opts.parentId;
      if (p.parentKey && !parentId) {
        result.failures.push({ item: p.title, reason: '상위 문서를 만들지 못해 건너뛰었습니다.' });
      } else {
        try {
          const created = await http.createPage({ title: p.title.slice(0, 300), ...(parentId ? { parentId } : {}), ...(p.icon ? { icon: p.icon } : {}) });
          pageIds.set(p.key, { id: created.id, version: created.version ?? 1, title: p.title, icon: p.icon });
          if (p.notionId) notionIds.set(p.notionId, { kind: 'page', id: created.id, title: p.title, icon: p.icon ?? null });
          result.pages.push({ id: created.id, title: p.title });
        } catch (e) {
          result.failures.push({ item: p.title, reason: errMsg(e) });
        }
      }
      emit({ done: prog.done + 1 });
    });
  }

  // ── 2) 데이터베이스 ──
  emit({ phase: 'databases' });
  for (const db of plan.databases) {
    if (signal.aborted) break;
    emit({ current: db.title });
    try {
      const parentPageId = db.parentKey ? pageIds.get(db.parentKey)?.id : opts.parentId;
      const created = await http.createDatabase({
        name: db.title.slice(0, 200) || '제목 없는 데이터베이스',
        description: '노션에서 가져옴',
        ...(parentPageId ? { parentPageId } : {}),
        ...(parentPageId && db.inline ? { isInline: true } : {}),
      });
      dbIds.set(db.key, { id: created.id, title: db.title, db });
      if (db.notionId) notionIds.set(db.notionId, { kind: 'db', id: created.id, title: db.title, inlineHere: false });
      for (const c of db.table.columns) {
        try {
          await http.createProperty(created.id, { name: c.name, type: c.type, ...(propertyConfig(c) ? { config: propertyConfig(c) } : {}) });
        } catch (e) {
          // 타입 설정이 거부되면 텍스트로 (값은 그대로 남는다)
          result.warnings.push({ item: `${db.title} · ${c.name}`, reason: `${errMsg(e)} → 텍스트 속성으로 만들었습니다.` });
          c.type = 'TEXT';
          c.config = undefined;
          await http.createProperty(created.id, { name: c.name, type: 'TEXT' }).catch(() => undefined);
        }
      }
      let imported = 0;
      let failedRows = 0;
      const rows = serverRows(db.table, db.records);
      if (rows.length > 1) {
        for (const chunk of csvChunks(rows)) {
          if (signal.aborted) break;
          const r = await http.importCsv(created.id, chunk);
          imported += r.imported;
          failedRows += r.failedRows;
          for (const er of (r.errors ?? []).slice(0, 5)) result.warnings.push({ item: `${db.title} ${er.row}행${er.column ? ` · ${er.column}` : ''}`, reason: er.message });
        }
      }
      result.databases.push({ id: created.id, title: db.title, imported, failedRows, rowPages: 0 });
    } catch (e) {
      result.failures.push({ item: `데이터베이스 ${db.title}`, reason: errMsg(e) });
    }
    emit({ done: prog.done + 1 });
  }

  // 행 ID 맞추기 (가져온 순서 = 위치 순서, 실패한 행은 건너뛰며 제목으로 정렬 맞춤)
  const rowIdOf = new Map<string, (string | null)[]>();
  const needRows = new Set(plan.rowPages.map((r) => r.dbKey));
  for (const [key, d] of dbIds) {
    if (!needRows.has(key) || signal.aborted) continue;
    try {
      const rows = await http.rowTitles(d.id);
      const ids: (string | null)[] = [];
      let ptr = 0;
      const titles = d.db.records.slice(1).map((r) => cleanCell(r[0] ?? '').slice(0, 2000));
      for (const t of titles) {
        const at = rows.findIndex((r, i) => i >= ptr && r.title.trim() === t);
        if (at >= 0) {
          ids.push(rows[at].id);
          ptr = at + 1;
        } else ids.push(null);
      }
      rowIdOf.set(key, ids);
    } catch (e) {
      result.failures.push({ item: `${d.title} 항목 본문`, reason: errMsg(e) });
    }
  }

  // ── 링크 대상 ──
  const pathTargets = new Map<string, RefTarget>();
  for (const p of plan.pages) {
    const id = pageIds.get(p.key);
    if (id) pathTargets.set(p.path, { kind: 'page', id: id.id, title: p.title, icon: p.icon ?? null });
  }
  for (const [, d] of dbIds) if (!d.db.htmlInline) pathTargets.set(d.db.path, { kind: 'db', id: d.id, title: d.title, inlineHere: false });
  const filesByPath = new Map(plan.files.map((f) => [f.path, f]));
  const uploads = new Map<string, Promise<RefTarget>>();
  prog.files.total = plan.files.length;
  prog.files.totalBytes = plan.files.reduce((s, f) => s + f.size, 0);

  const uploadSlot = semaphore(UPLOAD_CONCURRENCY);
  const upload = (f: PlanFile, pageId: string): Promise<RefTarget> => {
    let pending = uploads.get(f.path);
    if (pending) return pending;
    pending = uploadSlot(async (): Promise<RefTarget> => {
      const name = baseName(f.path);
      const mime = guessMime(name);
      let last = 0;
      try {
        if (!mime) throw new Error('지원하지 않는 파일 형식');
        const blob = await f.entry.blob(mime);
        const file = typeof File !== 'undefined' ? new File([blob], name, { type: mime }) : Object.assign(blob, { name });
        const r = await http.upload(file as Blob & { name: string }, pageId, signal, (n) => {
          prog.files.bytes += n - last;
          last = n;
          emit();
        });
        result.files.uploaded += 1;
        return { kind: 'file', id: r.id, name: r.originalName || name, size: r.size, mime: r.detectedMime ?? r.mimeType };
      } catch (e) {
        if (e instanceof UploadAbortedError || signal.aborted) return { kind: 'failed', name, reason: '취소됨' };
        result.files.failed += 1;
        result.failures.push({ item: f.path, reason: errMsg(e) });
        return { kind: 'failed', name, reason: errMsg(e) };
      } finally {
        prog.files.bytes += f.size - last;
        prog.files.done += 1;
        emit();
      }
    });
    uploads.set(f.path, pending);
    return pending;
  };

  /** 한 페이지: 참조 파일 업로드 → 변환 → (속한 미참조 파일 카드 추가) → 저장 */
  const fillPage = async (p: PlanPage | PlanRowPage, pageId: string, version: number, extra: { propertyKeys?: Set<string>; ownedDbKeys?: Set<string>; canSplit?: boolean }) => {
    const dom = pageDom(p.source, p.format, p.title, extra.propertyKeys);
    const refs = localRefs(dom.root, p.path);
    const coverPath = dom.coverSrc ? resolveHref(dirName(p.path), dom.coverSrc) : null;
    if (coverPath) refs.push(coverPath);
    const resolved = new Map<string, RefTarget>();
    const toUpload = [...new Set(refs)].map((r) => filesByPath.get(r)).filter((f): f is PlanFile => !!f);
    const owned = plan.files.filter((f) => f.ownerKey === p.key && !f.referenced);
    await pool([...toUpload, ...owned], 8, signal, async (f) => {
      resolved.set(f.path, await upload(f, pageId));
    });
    if (signal.aborted) return;
    const ownedDbs = extra.ownedDbKeys ?? new Set<string>();
    const conv = convertDom(dom, {
      path: p.path,
      title: p.title,
      propertyKeys: extra.propertyKeys,
      target: (path) => {
        const r = resolved.get(path);
        if (r) return r;
        const t = pathTargets.get(path) ?? pathTargets.get(path.replace(/_all(\.csv)$/i, '$1'));
        if (t?.kind === 'db') {
          const key = stripExt(path).replace(/_all$/, '');
          return { ...t, inlineHere: ownedDbs.has(key) };
        }
        if (t) return t;
        // _all.csv 와 일반 .csv 중 하나만 쓴 경우
        for (const [, d] of dbIds) if (stripExt(d.db.path).replace(/_all$/, '') === stripExt(path).replace(/_all$/, '')) return { kind: 'db', id: d.id, title: d.title, inlineHere: ownedDbs.has(d.db.key) };
        return null;
      },
      notionTarget: (nid) => notionIds.get(nid) ?? null,
      inlineCollection: (ordinal) => {
        const d = dbIds.get(`${p.key}#db${ordinal}`);
        return d ? { kind: 'db', id: d.id, title: d.title, inlineHere: true } : null;
      },
    });
    const content = [...(conv.doc.content ?? [])];
    if (content.length === 1 && content[0].type === 'paragraph' && !content[0].content) content.pop();
    // 본문에서 링크하지 않은 소속 데이터베이스 → 맨 끝에 인라인 블록
    for (const key of ownedDbs) {
      const d = dbIds.get(key);
      if (d && d.db.inline && !conv.placedDatabases.has(d.id)) content.push({ type: 'inlineDatabase', attrs: { databaseId: d.id, blockId: null, linked: false } });
    }
    // 본문에서 쓰지 않은 이 페이지 폴더의 파일 → 맨 끝에 파일 카드
    const leftovers = owned.filter((f) => !conv.usedFiles.has(f.path));
    if (leftovers.length) {
      content.push({ type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: '첨부 파일' }] });
      for (const f of leftovers) {
        const t = resolved.get(f.path);
        if (t?.kind === 'file') content.push({ type: 'fileAttachment', attrs: { href: fileUrl(t.id), name: t.name, size: t.size, mime: t.mime, fileId: t.id } });
        else if (t?.kind === 'failed') content.push({ type: 'paragraph', content: [{ type: 'text', text: `⚠️ 첨부 파일을 가져오지 못했습니다: ${t.name} (${t.reason})`, marks: [{ type: 'italic' }] }] });
      }
    }
    if (conv.brokenLinks.length) result.warnings.push({ item: p.title, reason: `찾지 못한 링크 ${conv.brokenLinks.length}개는 글자만 남겼습니다.` });
    const { doc, fixed } = validateDoc({ type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] });
    if (fixed) result.warnings.push({ item: p.title, reason: `변환할 수 없는 블록 ${fixed}개는 글자만 남겼습니다.` });
    const groups = splitBlocks(doc.content ?? []);
    if (groups.length > 1) {
      if (!extra.canSplit) throw new Error('본문이 너무 큽니다. 노션에서 페이지를 나눈 뒤 다시 가져오세요.');
      // 이어지는 내용은 하위 문서 "(2)", "(3)"… 로 만들고 첫 문서 끝에 링크
      const links: JSONNode[] = [];
      for (let i = 1; i < groups.length; i++) {
        const title = `${p.title} (${i + 1})`.slice(0, 300);
        const c = await http.createPage({ title, parentId: pageId });
        await http.saveContent(c.id, { type: 'doc', content: groups[i] }, c.version ?? 1);
        result.pages.push({ id: c.id, title });
        links.push({ type: 'pageLink', attrs: { pageId: c.id, title, icon: null } });
      }
      result.warnings.push({ item: p.title, reason: `본문이 커서 ${groups.length}개 문서로 나누었습니다.` });
      await http.saveContent(pageId, { type: 'doc', content: [...groups[0], ...links] }, version);
    } else {
      await http.saveContent(pageId, doc, version);
    }
    const cover = conv.coverPath ? resolved.get(conv.coverPath) : null;
    const patch: { icon?: string; coverUrl?: string } = {};
    if (cover?.kind === 'file') patch.coverUrl = fileUrl(cover.id);
    if (conv.icon && conv.icon !== p.icon) patch.icon = conv.icon;
    if (Object.keys(patch).length) await http.updatePage(pageId, patch).catch((e) => result.warnings.push({ item: p.title, reason: `아이콘·커버: ${errMsg(e)}` }));
  };

  // 행 본문 페이지 미리 만들기 (다른 페이지에서 항목 본문으로 거는 링크도 바꿀 수 있게)
  emit({ phase: 'rowPages' });
  const rowPageReady = new Map<string, { pageId: string; version: number }>();
  await pool(plan.rowPages, PAGE_CONCURRENCY, signal, async (r) => {
    emit({ current: r.title });
    const d = dbIds.get(r.dbKey);
    const rowId = rowIdOf.get(r.dbKey)?.[r.rowIndex] ?? null;
    try {
      if (!d) throw new Error('데이터베이스를 만들지 못했습니다.');
      if (!rowId) throw new Error('데이터베이스에서 해당 행을 찾지 못했습니다.');
      const ensured = await http.ensureRowPage(d.id, rowId);
      if (!ensured.pageId) throw new Error('행 본문을 만들 권한이 없습니다.');
      // 새로 만든 행 페이지는 버전 1
      const version = ensured.created ? 1 : await http.pageVersion(ensured.pageId);
      rowPageReady.set(r.key, { pageId: ensured.pageId, version });
      pathTargets.set(r.path, { kind: 'page', id: ensured.pageId, title: r.title, icon: r.icon ?? null });
      if (r.notionId) notionIds.set(r.notionId, { kind: 'page', id: ensured.pageId, title: r.title, icon: r.icon ?? null });
    } catch (e) {
      result.failures.push({ item: `${d?.title ?? ''} · ${r.title}`, reason: errMsg(e) });
    }
    emit({ done: prog.done + 1 });
  });

  // ── 3) 문서 본문 ──
  emit({ phase: 'content' });
  const dbsByParent = new Map<string, Set<string>>();
  for (const d of plan.databases) if (d.parentKey) dbsByParent.set(d.parentKey, new Set([...(dbsByParent.get(d.parentKey) ?? []), d.key]));
  await pool(plan.pages.filter((p) => pageIds.has(p.key)), PAGE_CONCURRENCY, signal, async (p) => {
    const id = pageIds.get(p.key)!;
    emit({ current: p.title });
    try {
      await fillPage(p, id.id, id.version, { ownedDbKeys: dbsByParent.get(p.key), canSplit: true });
    } catch (e) {
      result.failures.push({ item: p.title, reason: errMsg(e) });
    }
    emit({ done: prog.done + 1 });
  });
  prog.done += plan.pages.length - pageIds.size;

  // ── 4) 행 본문 페이지 ──
  emit({ phase: 'rowPages' });
  const dbByKey = new Map(plan.databases.map((d) => [d.key, d]));
  await pool(plan.rowPages.filter((r) => rowPageReady.has(r.key)), PAGE_CONCURRENCY, signal, async (r) => {
    emit({ current: r.title });
    const d = dbIds.get(r.dbKey)!;
    const ready = rowPageReady.get(r.key)!;
    try {
      const db = dbByKey.get(r.dbKey)!;
      const keys = new Set((db.records[0] ?? []).map((h) => h.trim()).filter(Boolean));
      await fillPage(r, ready.pageId, ready.version, { propertyKeys: keys });
      const rd = result.databases.find((x) => x.id === d.id);
      if (rd) rd.rowPages += 1;
    } catch (e) {
      result.failures.push({ item: `${d.title} · ${r.title}`, reason: errMsg(e) });
    }
    emit({ done: prog.done + 1 });
  });
  prog.done += plan.rowPages.length - rowPageReady.size;

  // 어느 페이지에도 쓰이지 않은 파일 (소속 페이지를 만들지 못한 경우 등)
  for (const f of plan.files) if (!uploads.has(f.path) && !signal.aborted) result.warnings.push({ item: f.path, reason: '소속 페이지가 없어 올리지 않았습니다.' });

  result.cancelled = signal.aborted;
  emit({ phase: 'done', current: '' });
  return result;
}
