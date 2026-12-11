'use client';
import { generateJSON } from '@tiptap/react';
import { unzipSync } from 'fflate';
import { marked } from 'marked';
import { api, apiPost, apiPut } from '@/lib/api';
import { buildExtensions } from './extensions';

/**
 * 노션 내보내기(Markdown & CSV, zip 또는 개별 파일) → 오감 문서·데이터베이스.
 * - .md → 문서 (노션 폴더 구조대로 하위 문서)
 * - .csv → 데이터베이스 (첫 열 = 이름, 나머지 열은 텍스트 속성)
 * 브라우저에서 변환하고, 서버에는 기존 문서·DB API 로만 저장한다 (서버 쪽 권한 검사 그대로).
 */

export const MAX_DOCS = 300;
const MAX_TOTAL_BYTES = 200 * 1024 * 1024;

interface Entry { path: string; data: Uint8Array }

export interface ImportPlan {
  docs: { key: string; title: string; parentKey: string | null; markdown: string }[];
  databases: { title: string; csv: string }[];
  skipped: { images: number; rowPages: number; other: number };
}

export interface ImportProgress { done: number; total: number; current: string }
export interface ImportResult {
  docs: { id: string; title: string }[];
  databases: { id: string; title: string; imported: number; failedRows: number }[];
  failures: { title: string; message: string }[];
}

const decoder = new TextDecoder('utf-8');
const NOTION_ID = /\s+[0-9a-f]{32}$/i;
const base = (p: string) => p.split('/').pop() ?? p;
const stripExt = (p: string) => p.replace(/\.[^./]+$/, '');
/** "회의록 1a2b…(32자리)" → "회의록" */
export const cleanTitle = (name: string) => stripExt(name).replace(NOTION_ID, '').replace(/_all$/, '').replace(NOTION_ID, '').trim() || '제목 없음';

function expandZip(data: Uint8Array, prefix = '', depth = 0): Entry[] {
  const files = unzipSync(data);
  const out: Entry[] = [];
  for (const [path, bytes] of Object.entries(files)) {
    if (path.endsWith('/') || path.startsWith('__MACOSX/') || base(path).startsWith('.')) continue;
    // 노션은 큰 내보내기를 zip 안의 zip 으로 나눈다 (1단계만 풀기)
    if (/\.zip$/i.test(path) && depth < 1) out.push(...expandZip(bytes, prefix, depth + 1));
    else out.push({ path: prefix + path, data: bytes });
  }
  return out;
}

export async function readEntries(files: File[]): Promise<Entry[]> {
  const total = files.reduce((s, f) => s + f.size, 0);
  if (total > MAX_TOTAL_BYTES) throw new Error('파일이 너무 큽니다 (최대 200MB). 나누어 가져오세요.');
  const out: Entry[] = [];
  for (const f of files) {
    const data = new Uint8Array(await f.arrayBuffer());
    if (/\.zip$/i.test(f.name)) out.push(...expandZip(data));
    else out.push({ path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, data });
  }
  return out;
}

export function planImport(entries: Entry[]): ImportPlan {
  const skipped = { images: 0, rowPages: 0, other: 0 };
  const csvs = entries.filter((e) => /\.csv$/i.test(e.path));
  // 같은 DB 의 '_all' 버전(하위 페이지 포함)이 있으면 그것만 사용
  const csvByBase = new Map<string, Entry>();
  for (const c of csvs) {
    const key = stripExt(c.path).replace(/_all$/, '');
    const prev = csvByBase.get(key);
    if (!prev || /_all\.csv$/i.test(c.path)) csvByBase.set(key, c);
  }
  const dbFolders = [...csvByBase.keys()];
  const databases = [...csvByBase.entries()].map(([key, e]) => ({ title: cleanTitle(base(key)), csv: decoder.decode(e.data).replace(/^﻿/, '') }));

  const mdEntries = entries.filter((e) => /\.md$/i.test(e.path));
  const docs: ImportPlan['docs'] = [];
  const mdKeys = new Set(mdEntries.map((e) => stripExt(e.path)));
  for (const e of mdEntries) {
    const key = stripExt(e.path);
    // DB 항목(행)의 본문 페이지는 DB 폴더 안에 있다 → 건너뜀
    if (dbFolders.some((f) => key.startsWith(`${f}/`))) {
      skipped.rowPages += 1;
      continue;
    }
    const dir = key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : '';
    docs.push({ key, title: cleanTitle(base(e.path)), parentKey: dir && mdKeys.has(dir) ? dir : null, markdown: decoder.decode(e.data).replace(/^﻿/, '') });
  }
  for (const e of entries) {
    if (/\.(md|csv)$/i.test(e.path)) continue;
    if (/\.(png|jpe?g|gif|webp|svg|bmp|heic)$/i.test(e.path)) skipped.images += 1;
    else skipped.other += 1;
  }
  // 부모가 먼저 만들어지도록 깊이 순 정렬
  docs.sort((a, b) => a.key.split('/').length - b.key.split('/').length || a.key.localeCompare(b.key));
  return { docs, databases, skipped };
}

/** Markdown → Tiptap JSON (편집기와 같은 확장 구성) */
export function markdownToDoc(markdown: string, title: string): Record<string, unknown> {
  let md = markdown.replace(/\r\n/g, '\n');
  // 첫 줄의 "# 제목" 은 문서 제목과 중복되므로 제거
  md = md.replace(/^\s*#\s+(.+)\n?/, (m, t: string) => (t.trim() === title || cleanTitle(t) === title ? '' : m));
  // 상대 경로 이미지는 가져올 수 없으므로 안내 문구로
  md = md.replace(/!\[([^\]]*)\]\((?!https?:)[^)]*\)/g, (_m, alt: string) => `*(이미지${alt ? `: ${alt}` : ''} — 노션 내보내기 폴더에서 따로 첨부하세요)*`);
  // 노션 내부 페이지 링크(.md, 상대 경로)는 글자만 남김
  md = md.replace(/\[([^\]]+)\]\((?!https?:|mailto:)[^)]*\)/g, '$1');
  const html = marked.parse(md, { gfm: true, breaks: false, async: false }) as string;
  const dom = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  // 체크박스 목록 → Tiptap 할 일 목록
  dom.querySelectorAll('ul').forEach((ul) => {
    const items = [...ul.children].filter((c) => c.tagName === 'LI');
    const boxOf = (li: Element) => {
      const first = li.firstElementChild;
      const el = first?.tagName === 'P' ? first.firstElementChild : first;
      return el?.tagName === 'INPUT' && el.getAttribute('type') === 'checkbox' ? (el as HTMLInputElement) : null;
    };
    if (!items.length || !items.every((li) => boxOf(li))) return;
    ul.setAttribute('data-type', 'taskList');
    items.forEach((li) => {
      const box = boxOf(li)!;
      li.setAttribute('data-type', 'taskItem');
      li.setAttribute('data-checked', String(box.checked || box.hasAttribute('checked')));
      box.remove();
    });
  });
  // 노션 <aside>(콜아웃) 등 알 수 없는 블록은 문단으로
  dom.querySelectorAll('aside').forEach((a) => {
    const p = dom.createElement('blockquote');
    p.innerHTML = a.innerHTML;
    a.replaceWith(p);
  });
  return generateJSON(dom.body.innerHTML, buildExtensions());
}

/** 첫 열(노션 'Name'/'이름')을 DB 제목 속성 '이름' 으로 맞춘다 */
export function retitleCsv(csv: string): string {
  if (csv.startsWith('"')) {
    let i = 1;
    for (; i < csv.length; i += 1) {
      if (csv[i] === '"') {
        if (csv[i + 1] === '"') i += 1;
        else break;
      }
    }
    return `이름${csv.slice(i + 1)}`;
  }
  const end = csv.search(/[,\n\r]/);
  return end < 0 ? '이름' : `이름${csv.slice(end)}`;
}

export async function runImport(plan: ImportPlan, opts: { parentId?: string }, onProgress: (p: ImportProgress) => void): Promise<ImportResult> {
  const result: ImportResult = { docs: [], databases: [], failures: [] };
  const docs = plan.docs.slice(0, MAX_DOCS);
  const total = docs.length + plan.databases.length;
  let done = 0;
  const ids = new Map<string, string>();
  for (const d of docs) {
    onProgress({ done, total, current: d.title });
    try {
      const parentId = d.parentKey ? ids.get(d.parentKey) : opts.parentId;
      const created = await apiPost<{ id: string; version: number }>('/documents', { title: d.title.slice(0, 300), ...(parentId ? { parentId } : {}) });
      ids.set(d.key, created.id);
      const content = markdownToDoc(d.markdown, d.title);
      await apiPut(`/documents/${created.id}/content`, { content, baseVersion: created.version ?? 1 });
      result.docs.push({ id: created.id, title: d.title });
    } catch (e) {
      result.failures.push({ title: d.title, message: (e as Error).message });
    }
    done += 1;
  }
  for (const db of plan.databases) {
    onProgress({ done, total, current: db.title });
    try {
      const created = await apiPost<{ id: string }>('/databases', { name: db.title.slice(0, 200), description: '노션에서 가져옴' });
      const form = new FormData();
      form.append('file', new Blob([retitleCsv(db.csv)], { type: 'text/csv' }), 'import.csv');
      form.append('createMissing', 'true');
      const r = await api<{ imported: number; failedRows: number }>(`/databases/${created.id}/import`, { method: 'POST', body: form });
      result.databases.push({ id: created.id, title: db.title, imported: r.imported, failedRows: r.failedRows });
    } catch (e) {
      result.failures.push({ title: db.title, message: (e as Error).message });
    }
    done += 1;
  }
  onProgress({ done, total, current: '' });
  return result;
}
