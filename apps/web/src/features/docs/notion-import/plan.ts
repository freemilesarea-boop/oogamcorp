import { parseCsv, planTable, type TablePlan } from './csv';
import { baseName, cleanTitle, dirName, notionIdOf, resolveHref, stripExt, titleKey } from './paths';
import { isTextPath, type SourceEntry } from './source';

/**
 * 가져오기 계획: 노션 내보내기 파일 목록 → 만들 문서·데이터베이스·행 본문·첨부 파일.
 *  - 페이지 "A id.md" 의 하위 항목은 폴더 "A id/" 안에 있다 (하위 페이지, 첨부, 데이터베이스 CSV)
 *  - 데이터베이스 "DB id.csv"(또는 _all.csv) 의 행 본문은 "DB id/행 제목 id.md"
 *  - HTML 내보내기: 페이지 .html, 데이터베이스는 table.collection-content 가 든 .html
 */

export const MAX_PAGES = 2000;
export type PageFormat = 'md' | 'html';

export interface PlanPage {
  key: string;
  path: string;
  format: PageFormat;
  title: string;
  icon?: string;
  notionId: string | null;
  /** 부모 문서 key (없으면 가져오기 위치 바로 아래) */
  parentKey: string | null;
  source: string;
}

export interface PlanRowPage extends Omit<PlanPage, 'parentKey'> {
  dbKey: string;
  /** records 의 행 번호 (헤더 제외 0부터) */
  rowIndex: number;
}

export interface PlanDatabase {
  key: string;
  path: string;
  title: string;
  notionId: string | null;
  parentKey: string | null;
  /** 부모 문서 본문이 이 DB 를 링크(또는 HTML 인라인 표)로 품고 있음 → 인라인 블록 */
  inline: boolean;
  /** HTML 페이지 안 n번째 인라인 표 (그 페이지 key + 순번) */
  htmlInline?: { pageKey: string; ordinal: number };
  /** 헤더 포함 원본 행 */
  records: string[][];
  table: TablePlan;
}

export interface PlanFile {
  path: string;
  size: number;
  /** 이 파일이 속한 문서/행 페이지 key (폴더 기준) */
  ownerKey: string | null;
  /** 어떤 페이지 본문에서든 참조됨 */
  referenced: boolean;
  entry: SourceEntry;
}

export interface ImportPlan {
  format: PageFormat | 'mixed';
  pages: PlanPage[];
  rowPages: PlanRowPage[];
  databases: PlanDatabase[];
  files: PlanFile[];
  skipped: { path: string; reason: string }[];
  totals: { pages: number; databases: number; rows: number; rowPages: number; files: number; bytes: number };
}

const REF_RE = /\]\(\s*<([^>]+)>|\]\(\s*([^)\s]+)|(?:src|href)=["']([^"']+)["']/g;

/** 원문에서 상대 참조 경로 수집 (본문 파싱 없이 빠르게) */
function textRefs(source: string, path: string): string[] {
  const dir = dirName(path);
  const out: string[] = [];
  for (const m of source.matchAll(REF_RE)) {
    const p = resolveHref(dir, (m[1] ?? m[2] ?? m[3] ?? '').replace(/&amp;/g, '&'));
    if (p) out.push(p);
  }
  return out;
}

const EMOJI_TITLE = /^\s*#[ \t]+(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*)\s+(.+)$/mu;

/** HTML 데이터베이스 표 셀 → 노션 CSV 와 같은 모양의 문자열 */
function htmlCellText(td: Element): string {
  const selects = td.querySelectorAll('.selected-value');
  if (selects.length) return [...selects].map((s) => s.textContent?.trim() ?? '').filter(Boolean).join(', ');
  if (td.querySelector('.checkbox-on')) return 'Yes';
  if (td.querySelector('.checkbox-off')) return 'No';
  const time = td.querySelectorAll('time');
  if (time.length) return [...time].map((t) => (t.textContent ?? '').trim().replace(/^@/, '')).join(' → ');
  return (td.textContent ?? '').replace(/\s+/g, ' ').trim();
}

interface HtmlTable { records: string[][]; rowLinks: (string | null)[] }

function parseHtmlTable(table: Element, path: string): HtmlTable {
  const dir = dirName(path);
  const header = [...table.querySelectorAll('thead th')].map((th) => (th.textContent ?? '').replace(/\s+/g, ' ').trim());
  const records: string[][] = [header];
  const rowLinks: (string | null)[] = [];
  table.querySelectorAll('tbody tr').forEach((tr) => {
    const tds = [...tr.children].filter((c) => c.tagName === 'TD');
    if (!tds.length) return;
    records.push(tds.map(htmlCellText));
    const a = tds[0].querySelector('a[href]');
    rowLinks.push(a ? resolveHref(dir, a.getAttribute('href') ?? '') : null);
  });
  return { records, rowLinks };
}

/** 페이지 본문이 데이터베이스 표 하나뿐이면 (전체 페이지 DB) */
function htmlFullPageCollection(doc: Document): Element | null {
  const tables = doc.querySelectorAll('table.collection-content');
  if (tables.length !== 1) return null;
  const article = (doc.querySelector('article') ?? doc.body).cloneNode(true) as Element;
  article.querySelector('header')?.remove();
  article.querySelectorAll('table.collection-content').forEach((t) => t.remove());
  return article.textContent?.trim() ? null : tables[0];
}

export async function buildPlan(entries: SourceEntry[]): Promise<ImportPlan> {
  const skipped: ImportPlan['skipped'] = [];
  const texts = new Map<string, string>();
  for (const e of entries) {
    if (!isTextPath(e.path)) continue;
    if (e.size > 20 * 1024 * 1024) {
      skipped.push({ path: e.path, reason: '20MB 를 넘는 텍스트 파일은 가져오지 않습니다.' });
      continue;
    }
    texts.set(e.path, await e.text());
  }
  return planFromTexts(entries, texts, skipped);
}

export function planFromTexts(entries: SourceEntry[], texts: Map<string, string>, skipped: ImportPlan['skipped'] = []): ImportPlan {
  const htmlDocs = new Map<string, Document>();
  const parseHtml = (p: string) => {
    let d = htmlDocs.get(p);
    if (!d) {
      d = new DOMParser().parseFromString(texts.get(p) ?? '', 'text/html');
      htmlDocs.set(p, d);
    }
    return d;
  };

  // ── 데이터베이스 ──
  const csvByKey = new Map<string, string>();
  for (const p of texts.keys()) {
    if (!/\.csv$/i.test(p)) continue;
    const key = stripExt(p).replace(/_all$/, '');
    const prev = csvByKey.get(key);
    if (!prev || /_all\.csv$/i.test(p)) csvByKey.set(key, p);
  }
  const databases: PlanDatabase[] = [];
  const htmlRowLinks = new Map<string, (string | null)[]>();
  for (const [key, path] of csvByKey) {
    const records = parseCsv(texts.get(path) ?? '');
    if (!records.length) {
      skipped.push({ path, reason: '빈 CSV' });
      continue;
    }
    databases.push({ key, path, title: cleanTitle(baseName(key)), notionId: notionIdOf(key), parentKey: null, inline: false, records, table: planTable(records) });
  }
  // HTML: 전체 페이지 데이터베이스
  const htmlPaths = [...texts.keys()].filter((p) => /\.html?$/i.test(p) && !(p.toLowerCase() === 'index.html'));
  const htmlDbPaths = new Set<string>();
  for (const p of htmlPaths) {
    const table = htmlFullPageCollection(parseHtml(p));
    if (!table) continue;
    const key = stripExt(p);
    if (csvByKey.has(key)) continue;
    const t = parseHtmlTable(table, p);
    htmlDbPaths.add(p);
    htmlRowLinks.set(key, t.rowLinks);
    const title = parseHtml(p).querySelector('.page-title')?.textContent?.trim() || cleanTitle(baseName(p));
    databases.push({ key, path: p, title, notionId: notionIdOf(p), parentKey: null, inline: false, records: t.records, table: planTable(t.records) });
  }
  const dbKeys = new Set(databases.map((d) => d.key));

  // ── 페이지 / 행 페이지 ──
  const pagePaths = [...texts.keys()].filter((p) => (/\.(md|markdown)$/i.test(p) || htmlPaths.includes(p)) && !htmlDbPaths.has(p));
  const pageKeys = new Set(pagePaths.map(stripExt));
  /** 행 페이지로 쓰인 파일 → (dbKey) */
  const rowPageOf = new Map<string, string>();
  for (const p of pagePaths) {
    const dir = dirName(stripExt(p));
    if (dbKeys.has(dir)) rowPageOf.set(p, dir);
  }
  // HTML 표의 행 링크로 직접 연결된 행 페이지
  for (const [dbKey, links] of htmlRowLinks) for (const l of links) if (l && texts.has(l)) rowPageOf.set(l, dbKey);
  const rowKeys = new Set([...rowPageOf.keys()].map(stripExt));

  /** 가장 가까운 상위 문서 (데이터베이스 폴더·행 페이지 폴더는 건너뜀) */
  const nearestPage = (key: string): string | null => {
    let d = dirName(key);
    while (d) {
      if (pageKeys.has(d) && !rowKeys.has(d)) return d;
      d = dirName(d);
    }
    return null;
  };

  const pages: PlanPage[] = [];
  const rowPages: PlanRowPage[] = [];
  const rowCandidates = new Map<string, PlanRowPage[]>();
  for (const p of pagePaths) {
    const key = stripExt(p);
    const format: PageFormat = /\.html?$/i.test(p) ? 'html' : 'md';
    const source = texts.get(p) ?? '';
    let title = cleanTitle(baseName(p));
    let icon: string | undefined;
    if (format === 'html') {
      const d = parseHtml(p);
      title = d.querySelector('header .page-title')?.textContent?.trim() || title;
      const iconText = d.querySelector('header .page-header-icon')?.textContent?.trim();
      if (iconText && /^\p{Extended_Pictographic}/u.test(iconText)) icon = [...iconText][0] + ([...iconText][1] === '️' ? '️' : '');
    } else {
      const m = EMOJI_TITLE.exec(source.split('\n').find((l) => l.trim()) ?? '');
      if (m && m[2].trim() === title) icon = m[1];
    }
    const base = { key, path: p, format, title, icon, notionId: notionIdOf(p), source };
    const dbKey = rowPageOf.get(p);
    if (dbKey) {
      const row: PlanRowPage = { ...base, dbKey, rowIndex: -1 };
      rowCandidates.set(dbKey, [...(rowCandidates.get(dbKey) ?? []), row]);
    } else pages.push({ ...base, parentKey: nearestPage(key) });
  }

  // DB 소속 문서
  for (const db of databases) db.parentKey = nearestPage(db.key);

  // 행 페이지 ↔ 행 맞추기 (HTML: 링크, Markdown: 제목 + 순서)
  for (const db of databases) {
    const cands = (rowCandidates.get(db.key) ?? []).sort((a, b) => a.path.localeCompare(b.path));
    if (!cands.length) continue;
    const taken = new Set<number>();
    const links = htmlRowLinks.get(db.key);
    const pending: PlanRowPage[] = [];
    for (const c of cands) {
      const i = links ? links.indexOf(c.path) : -1;
      if (i >= 0 && !taken.has(i)) {
        taken.add(i);
        c.rowIndex = i;
        rowPages.push(c);
      } else pending.push(c);
    }
    const titles = db.records.slice(1).map((r) => titleKey(r[0] ?? ''));
    const unmatched: PlanRowPage[] = [];
    for (const c of pending) {
      const k = titleKey(c.title);
      const want = k === 'untitled' || k === '제목 없음' ? [k, ''] : [k];
      let i = titles.findIndex((t, idx) => !taken.has(idx) && want.includes(t));
      // 노션은 긴 제목을 파일 이름에서 자른다 → 앞부분 일치
      if (i < 0 && k.length >= 12) i = titles.findIndex((t, idx) => !taken.has(idx) && t.startsWith(k));
      if (i < 0) {
        unmatched.push(c);
        continue;
      }
      taken.add(i);
      c.rowIndex = i;
      rowPages.push(c);
    }
    // CSV 에 없는 행 본문 → 새 행으로 추가 (내용 손실 방지)
    for (const c of unmatched) {
      db.records.push([c.title]);
      c.rowIndex = db.records.length - 2;
      rowPages.push(c);
    }
  }

  // 링크된 DB → 인라인 (부모 문서 본문이 CSV 를 링크)
  const pageByKey = new Map(pages.map((p) => [p.key, p]));
  const allRefs = new Set<string>();
  for (const p of [...pages, ...rowPages]) {
    for (const r of textRefs(p.source, p.path)) allRefs.add(r);
    if (p.format === 'html') {
      const cover = parseHtml(p.path).querySelector('header img.page-cover-image')?.getAttribute('src');
      const c = cover ? resolveHref(dirName(p.path), cover) : null;
      if (c) allRefs.add(c);
    }
  }
  for (const db of databases) {
    const parent = db.parentKey ? pageByKey.get(db.parentKey) : null;
    if (!parent) continue;
    db.inline = textRefs(parent.source, parent.path).some((r) => r === db.path || stripExt(r).replace(/_all$/, '') === db.key);
  }
  // HTML 페이지 안 인라인 데이터베이스 표
  for (const p of pages) {
    if (p.format !== 'html') continue;
    const tables = parseHtml(p.path).querySelectorAll('table.collection-content');
    tables.forEach((table, ordinal) => {
      const t = parseHtmlTable(table, p.path);
      if (t.records.length < 1 || !t.records[0].length) return;
      const title = table.closest('.collection-content')?.querySelector('.collection-title')?.textContent?.trim()
        || table.parentElement?.querySelector('.collection-title')?.textContent?.trim() || `${p.title} 표 ${ordinal + 1}`;
      const key = `${p.key}#db${ordinal}`;
      databases.push({ key, path: p.path, title, notionId: null, parentKey: p.key, inline: true, htmlInline: { pageKey: p.key, ordinal }, records: t.records, table: planTable(t.records) });
      // 행 링크가 가리키는 html 은 행 페이지
      t.rowLinks.forEach((l, i) => {
        if (!l) return;
        const idx = pages.findIndex((x) => x.path === l);
        if (idx < 0) return;
        const [pg] = pages.splice(idx, 1);
        rowPages.push({ ...pg, dbKey: key, rowIndex: i });
      });
    });
  }

  // ── 첨부 파일 ──
  const ownerKeys = new Set([...pages.map((p) => p.key), ...rowPages.map((r) => r.key)]);
  const files: PlanFile[] = [];
  for (const e of entries) {
    if (isTextPath(e.path)) continue;
    let owner: string | null = null;
    let d = dirName(e.path);
    while (d) {
      if (ownerKeys.has(d)) {
        owner = d;
        break;
      }
      d = dirName(d);
    }
    files.push({ path: e.path, size: e.size, ownerKey: owner, referenced: allRefs.has(e.path), entry: e });
  }

  // 부모가 먼저 만들어지도록 깊이 순, 상한
  pages.sort((a, b) => a.key.split('/').length - b.key.split('/').length || a.key.localeCompare(b.key));
  if (pages.length > MAX_PAGES) {
    for (const p of pages.splice(MAX_PAGES)) skipped.push({ path: p.path, reason: `한 번에 문서 ${MAX_PAGES.toLocaleString()}개까지 가져올 수 있습니다.` });
  }
  const kept = new Set(pages.map((p) => p.key));
  for (const p of pages) if (p.parentKey && !kept.has(p.parentKey)) p.parentKey = null;

  const formats = new Set([...pages, ...rowPages].map((p) => p.format));
  const usefulFiles = files.filter((f) => f.referenced || f.ownerKey);
  for (const f of files) if (!f.referenced && !f.ownerKey) skipped.push({ path: f.path, reason: '어느 페이지에도 속하지 않는 파일' });
  return {
    format: formats.size > 1 ? 'mixed' : formats.has('html') ? 'html' : 'md',
    pages,
    rowPages,
    databases,
    files: usefulFiles,
    skipped,
    totals: {
      pages: pages.length,
      databases: databases.length,
      rows: databases.reduce((s, d) => s + Math.max(0, d.records.length - 1), 0),
      rowPages: rowPages.length,
      files: usefulFiles.length,
      bytes: usefulFiles.reduce((s, f) => s + f.size, 0),
    },
  };
}
