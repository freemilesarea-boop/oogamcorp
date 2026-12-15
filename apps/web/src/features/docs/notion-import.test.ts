// @vitest-environment happy-dom
import { strToU8, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { JSONNode } from './extensions/markdown';
import { buildPlan, cleanTitle, runImport, validateDoc, zipEntries, type ImportApi } from './notion-import';
import { ApiError } from '@/lib/api';
import { csvChunks, splitBlocks, withRetry } from './notion-import/run';
import { convertDom, pageDom, preprocessMarkdown, type ConvertContext, type RefTarget } from './notion-import/convert';
import { inferColumn, parseCsv, planTable, serverRows, serverValue } from './notion-import/csv';
import { parseNotionDate } from './notion-import/dates';
import { notionIdFromUrl, notionIdOf, resolveHref } from './notion-import/paths';
import { memoryEntry } from './notion-import/source';
import { decodeZipName, readZipIndex } from './notion-import/zip-reader';

const ID1 = '0123456789abcdef0123456789abcdef';
const ID2 = 'fedcba9876543210fedcba9876543210';
const ID3 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const ID4 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const enc = (s: string) => strToU8(s);

const zipBlob = (files: Zippable, level: 0 | 6 = 6) => new Blob([zipSync(files, { level }) as BlobPart], { type: 'application/zip' });

/** 노드 트리에서 type 으로 찾기 */
function find(n: JSONNode, type: string, out: JSONNode[] = []): JSONNode[] {
  if (n.type === type) out.push(n);
  for (const c of n.content ?? []) find(c, type, out);
  return out;
}

function convert(md: string, ctx: Partial<ConvertContext> = {}, format: 'md' | 'html' = 'md') {
  const full: ConvertContext = { path: ctx.path ?? `팀 위키 ${ID1}.md`, target: ctx.target ?? (() => null), ...ctx };
  const dom = pageDom(md, format, full.title, full.propertyKeys);
  const r = convertDom(dom, full);
  const v = validateDoc(r.doc);
  expect(v.fixed).toBe(0);
  return r;
}

describe('경로·이름', () => {
  it('cleans Notion export names and ids', () => {
    expect(cleanTitle(`회의록 ${ID1}.md`)).toBe('회의록');
    expect(cleanTitle(`업무 DB ${ID1}_all.csv`)).toBe('업무 DB');
    expect(cleanTitle('plain.md')).toBe('plain');
    expect(notionIdOf(`회의록 ${ID1}.md`)).toBe(ID1);
    expect(notionIdOf('회의록 01234567-89ab-cdef-0123-456789abcdef.md')).toBe(ID1);
    expect(notionIdFromUrl(`https://www.notion.so/team/Some-Page-${ID2}?pvs=4`)).toBe(ID2);
    expect(notionIdFromUrl('https://example.com/x')).toBeNull();
  });

  it('resolves URL-encoded relative links with Korean names', () => {
    expect(resolveHref(`팀 위키 ${ID1}`, `%EC%98%A8%EB%B3%B4%EB%94%A9%20${ID2}.md`)).toBe(`팀 위키 ${ID1}/온보딩 ${ID2}.md`);
    expect(resolveHref('a/b', '../c%20d/e.png#x')).toBe('a/c d/e.png');
    expect(resolveHref('a', 'https://x.com')).toBeNull();
    expect(resolveHref('a', '100%.png')).toBe('a/100%.png');
    // 맥(NFD) 한글 → NFC
    expect(resolveHref('', '한글.png'.normalize('NFD'))).toBe('한글.png');
  });
});

describe('ZIP 읽기', () => {
  it('reads stored and deflated entries lazily, expands root-level nested zips only', async () => {
    const inner = zipSync({ [`페이지 ${ID1}.md`]: enc('# 페이지\n본문'), [`페이지 ${ID1}/사진 1.png`]: PNG });
    const outer = zipBlob({ 'Export-1-Part-1.zip': [inner, { level: 0 }], [`기타 ${ID2}.md`]: enc('# 기타'), [`기타 ${ID2}/첨부.zip`]: zipSync({ 'a.txt': enc('a') }), '__MACOSX/._x': enc('x') });
    const entries = await zipEntries(outer);
    const paths = entries.map((e) => e.path).sort();
    expect(paths).toEqual([`기타 ${ID2}.md`, `기타 ${ID2}/첨부.zip`, `페이지 ${ID1}.md`, `페이지 ${ID1}/사진 1.png`].sort());
    const png = entries.find((e) => e.path.endsWith('.png'))!;
    expect(png.size).toBe(PNG.length);
    expect(new Uint8Array(await (await png.blob('image/png')).arrayBuffer())).toEqual(PNG);
    expect(await entries.find((e) => e.path === `페이지 ${ID1}.md`)!.text()).toBe('# 페이지\n본문');
  });

  it('decodes CP949 (Korean Windows) file names without the UTF-8 flag', async () => {
    // "한글" in EUC-KR
    expect(decodeZipName(new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb]), false)).toBe('한글');
    expect(decodeZipName(enc('한글'), false)).toBe('한글');
    const items = await readZipIndex(zipBlob({ '폴더/파일.md': enc('x') }));
    expect(items[0].name).toBe('폴더/파일.md');
  });
});

describe('날짜 해석', () => {
  it.each([
    ['March 5, 2024', { start: '2024-03-05', hasTime: false }],
    ['Mar 5, 2024 3:00 PM', { start: '2024-03-05T15:00+09:00', hasTime: true }],
    ['2024년 3월 5일', { start: '2024-03-05', hasTime: false }],
    ['2024년 3월 5일 오후 3:30', { start: '2024-03-05T15:30+09:00', hasTime: true }],
    ['2024/03/05', { start: '2024-03-05', hasTime: false }],
    ['03/25/2024', { start: '2024-03-25', hasTime: false }],
    ['March 5, 2024 → March 7, 2024', { start: '2024-03-05', end: '2024-03-07', hasTime: false }],
    ['March 5, 2024 10:00 AM → 11:30 AM', { start: '2024-03-05T10:00+09:00', end: '2024-03-05T11:30+09:00', hasTime: true }],
    ['2024년 3월 5일 오전 9:00 (GMT+9)', { start: '2024-03-05T09:00+09:00', hasTime: true }],
    ['March 5, 2024 9:00 AM (UTC)', { start: '2024-03-05T09:00+00:00', hasTime: true }],
  ])('%s', (input, want) => {
    expect(parseNotionDate(input)).toEqual(want);
  });

  it('rejects non-dates', () => {
    for (const s of ['hello', '2024-13-01', 'February 30, 2024', '12345', 'March 7, 2024 → March 5, 2024']) expect(parseNotionDate(s)).toBeNull();
  });
});

describe('CSV 속성 타입 추론', () => {
  it('parses quoted CSV with newlines and BOM', () => {
    expect(parseCsv('﻿Name,메모\r\nA,"줄1\n줄2, ""따옴표"""\r\n\r\nB,x')).toEqual([['Name', '메모'], ['A', '줄1\n줄2, "따옴표"'], ['B', 'x']]);
  });

  it.each([
    ['완료 여부', ['Yes', 'No', 'Yes'], 'CHECKBOX'],
    ['금액', ['1,200', '3.5', '-4'], 'NUMBER'],
    ['진척', ['50%', '10%'], 'NUMBER'],
    ['마감일', ['March 5, 2024', '2024년 3월 6일'], 'DATE'],
    ['URL', ['https://a.com', 'http://b.co/x'], 'URL'],
    ['이메일', ['a@b.com', 'c.d@e.co.kr'], 'EMAIL'],
    ['연락처', ['010-1234-5678', '02-123-4567'], 'PHONE'],
    ['상태', ['Not started', 'In progress', 'Done'], 'STATUS'],
    ['진행', ['시작 전', '진행 중', '완료', '완료'], 'STATUS'],
    ['태그', ['디자인, 개발', '개발', '기획, 디자인'], 'MULTI_SELECT'],
    ['우선순위', ['높음', '낮음', '중간'], 'SELECT'],
    ['부서', ['영업', '영업', '개발', '개발', '영업'], 'SELECT'],
    ['담당자', ['도형준', '김민서', '이수진'], 'TEXT'],
    ['메모', ['오늘은, 회의를 길게 했고 결론이 났다', '다른 메모'], 'TEXT'],
    ['우편번호', ['06234', '13494'], 'TEXT'],
    ['빈 열', ['', ''], 'TEXT'],
  ])('%s → %s', (header, values, type) => {
    expect(inferColumn(header, values).type).toBe(type);
  });

  it('creates options (status groups, colors) and converts values for the server import', () => {
    const st = inferColumn('Status', ['Not started', 'In progress', 'Done']);
    expect(st.config?.options).toEqual([
      { name: 'Not started', color: 'gray', group: 'todo' },
      { name: 'In progress', color: 'blue', group: 'in_progress' },
      { name: 'Done', color: 'green', group: 'complete' },
    ]);
    const pct = inferColumn('p', ['50%']);
    expect(pct.config?.format).toBe('percent');
    expect(serverValue(pct, '50%')).toBe('0.5');
    expect(serverValue({ type: 'CHECKBOX' }, 'Yes')).toBe('true');
    expect(serverValue({ type: 'DATE' }, 'March 5, 2024 → March 7, 2024')).toBe('2024-03-05 ~ 2024-03-07');
    expect(serverValue({ type: 'NUMBER', config: { format: 'currency_krw' } }, '₩1,200')).toBe('1200');
    // 관계 열의 "(../DB/행.md)" 꼬리 제거
    expect(serverValue({ type: 'TEXT' }, `프로젝트 A (../프로젝트%20${ID2}/프로젝트%20A%20${ID3}.md)`)).toBe('프로젝트 A');
  });

  it('plans columns: first column is the title, duplicate/colliding names are renamed', () => {
    const rec = parseCsv('Name,이름,Tags,Tags,Done\nA,x,"a, b",1,Yes\nB,y,a,2,No');
    const t = planTable(rec);
    expect(t.columns.map((c) => [c.name, c.type])).toEqual([['이름 2', 'TEXT'], ['Tags', 'MULTI_SELECT'], ['Tags 2', 'NUMBER'], ['Done', 'CHECKBOX']]);
    expect(serverRows(t, rec)).toEqual([['이름', '이름 2', 'Tags', 'Tags 2', 'Done'], ['A', 'x', 'a, b', '1', 'true'], ['B', 'y', 'a', '2', 'false']]);
  });
});

describe('본문 변환 (Markdown)', () => {
  it('converts tasks, tables, code languages, math, headings and drops the duplicate title', () => {
    const md = [
      '# 온보딩', '', '## 준비물', '', '- [ ] 노트북', '- [x] 계정', '', '| 항목 | 담당 |', '| --- | --- |', '| 장비 | 민서 |', '',
      '```python', 'print("hi")', '```', '', '```plain text', 'x', '```', '', '$$', 'E = mc^2', '$$', '', '인라인 수식 $a^2$ 와 금액 $5 and $10', '',
      '**굵게** *기울임* ~~취소~~ `코드`',
    ].join('\n');
    const { doc } = convert(md, { title: '온보딩' });
    const types = doc.content!.map((n) => n.type);
    expect(types).toEqual(['heading', 'taskList', 'table', 'codeBlock', 'codeBlock', 'mathBlock', 'paragraph', 'paragraph']);
    expect(JSON.stringify(doc)).not.toContain('"온보딩"');
    expect(find(doc, 'taskItem').map((t) => t.attrs?.checked)).toEqual([false, true]);
    expect(doc.content![3].attrs?.language).toBe('python');
    expect(doc.content![4].attrs?.language).toBe('plaintext');
    expect(doc.content![5].attrs?.latex).toBe('E = mc^2');
    expect(find(doc, 'mathInline').map((m) => m.attrs?.latex)).toEqual(['a^2']);
    expect(JSON.stringify(doc.content![6])).toContain('$5 and $10');
    const marks = doc.content![7].content!.flatMap((t) => (t.marks ?? []).map((m) => m.type));
    expect(marks).toEqual(['bold', 'italic', 'strike', 'code']);
  });

  it('converts Notion callouts (<aside>) and toggles (<details>)', () => {
    const md = '<aside>\n💡 **중요:** 이것을 꼭 읽으세요\n\n두 번째 줄\n</aside>\n\n<details>\n<summary>**토글** 제목</summary>\n\n숨은 내용\n\n- 항목\n</details>\n\n<aside>\n<img src="/icons/star_yellow.svg" alt="/icons/star_yellow.svg" width="40px" />\n아이콘 이미지 콜아웃\n</aside>';
    const { doc } = convert(md);
    const [callout, toggle, callout2] = doc.content!;
    expect(callout.type).toBe('callout');
    expect(callout.attrs?.emoji).toBe('💡');
    expect(JSON.stringify(callout)).toContain('이것을 꼭 읽으세요');
    expect(JSON.stringify(callout.content)).not.toContain("💡");
    expect(toggle.type).toBe('toggle');
    expect(toggle.content![0].content!.map((t) => t.text)).toEqual(['토글', ' 제목']);
    expect(toggle.content![1].content!.map((n) => n.type)).toEqual(['paragraph', 'bulletList']);
    expect(callout2.type).toBe('callout');
    expect(JSON.stringify(callout2)).not.toContain('icons');
  });

  it('rewrites links: pages → page link block / internal link, DB → inline block, files → media, URLs → bookmark/embed', () => {
    const targets: Record<string, RefTarget> = {
      [`팀 위키 ${ID1}/온보딩 ${ID2}.md`]: { kind: 'page', id: 'p-2', title: '온보딩' },
      [`팀 위키 ${ID1}/업무 ${ID3}.csv`]: { kind: 'db', id: 'db-1', title: '업무', inlineHere: true },
      [`팀 위키 ${ID1}/로고 이미지.png`]: { kind: 'file', id: '11111111-1111-4111-8111-111111111111', name: '로고 이미지.png', size: 12, mime: 'image/png' },
      [`팀 위키 ${ID1}/회의 녹음.mp3`]: { kind: 'file', id: '22222222-2222-4222-8222-222222222222', name: '회의 녹음.mp3', size: 99, mime: 'audio/mpeg' },
      [`팀 위키 ${ID1}/계약서.pdf`]: { kind: 'failed', name: '계약서.pdf', reason: '파일 크기가 허용 한도를 초과했습니다.' },
    };
    const md = [
      `[온보딩](%ED%8C%80%20%EC%9C%84%ED%82%A4%20${ID1}/%EC%98%A8%EB%B3%B4%EB%94%A9%20${ID2}.md)`, '',
      `자세한 건 [온보딩 문서](%ED%8C%80%20%EC%9C%84%ED%82%A4%20${ID1}/%EC%98%A8%EB%B3%B4%EB%94%A9%20${ID2}.md) 참고`, '',
      `[업무](%ED%8C%80%20%EC%9C%84%ED%82%A4%20${ID1}/%EC%97%85%EB%AC%B4%20${ID3}.csv)`, '',
      `![로고](%ED%8C%80%20%EC%9C%84%ED%82%A4%20${ID1}/%EB%A1%9C%EA%B3%A0%20%EC%9D%B4%EB%AF%B8%EC%A7%80.png)`, '',
      `[회의 녹음.mp3](팀%20위키%20${ID1}/회의%20녹음.mp3)`, '',
      `[계약서.pdf](팀%20위키%20${ID1}/계약서.pdf)`, '',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ', '',
      '[https://example.com/article](https://example.com/article)', '',
      `[없는 페이지](없음%20${ID4}.md)`, '',
      `[노션 링크](https://www.notion.so/Onboarding-${ID2})`,
    ].join('\n');
    const r = convert(md, {
      path: `팀 위키 ${ID1}.md`,
      target: (p) => targets[p] ?? null,
      notionTarget: (nid) => (nid === ID2 ? { kind: 'page', id: 'p-2', title: '온보딩' } : null),
    });
    const types = r.doc.content!.map((n) => n.type);
    expect(types).toEqual(['pageLink', 'paragraph', 'inlineDatabase', 'image', 'audioBlock', 'paragraph', 'embed', 'bookmark', 'paragraph', 'pageLink']);
    expect(r.doc.content![0].attrs).toMatchObject({ pageId: 'p-2', title: '온보딩' });
    expect(JSON.stringify(r.doc.content![1])).toContain('/admin/docs/p-2');
    expect(r.doc.content![2].attrs).toMatchObject({ databaseId: 'db-1' });
    expect(r.doc.content![3].attrs).toMatchObject({ fileId: '11111111-1111-4111-8111-111111111111', src: '/api/v1/files/11111111-1111-4111-8111-111111111111/download' });
    expect(r.doc.content![4].attrs).toMatchObject({ fileId: '22222222-2222-4222-8222-222222222222', mime: 'audio/mpeg' });
    expect(JSON.stringify(r.doc.content![5])).toContain('계약서.pdf');
    expect(r.doc.content![7].attrs?.url).toBe('https://example.com/article');
    // 찾지 못한 내부 링크는 글자만
    expect(JSON.stringify(r.doc.content![8])).not.toContain('href');
    expect(r.brokenLinks).toHaveLength(1);
    // notion.so 주소도 가져온 페이지로
    expect(r.doc.content![9].attrs).toMatchObject({ pageId: 'p-2' });
    expect([...r.usedFiles].sort()).toEqual([`팀 위키 ${ID1}/계약서.pdf`, `팀 위키 ${ID1}/로고 이미지.png`, `팀 위키 ${ID1}/회의 녹음.mp3`]);
  });

  it('strips row-page property lines and takes an emoji in the title as icon', () => {
    const r = convert('# 🚀 출시 준비\n\n상태: 진행 중\n담당: 민서\n\n본문 시작', { title: '출시 준비', propertyKeys: new Set(['상태', '담당']) });
    expect(r.icon).toBe('🚀');
    expect(r.doc.content!.map((n) => JSON.stringify(n))).toHaveLength(1);
    expect(JSON.stringify(r.doc)).toContain('본문 시작');
    expect(JSON.stringify(r.doc)).not.toContain('진행 중');
  });

  it('keeps math-like text inside code untouched', () => {
    expect(preprocessMarkdown('```\n$$x$$\n```\n`$a$`')).toBe('```\n$$x$$\n```\n`$a$`');
  });
});

describe('본문 변환 (HTML 내보내기)', () => {
  const html = `<html><head><title>설계</title></head><body><article class="page sans"><header>
    <img class="page-cover-image" src="%EC%84%A4%EA%B3%84%20${ID1}/cover.png">
    <div class="page-header-icon"><span class="icon">📐</span></div><h1 class="page-title">설계</h1></header>
    <div class="page-body">
      <h2>개요</h2><p>글 <mark class="highlight-red">빨강</mark> <a href="https://example.com">링크</a></p>
      <ul class="bulleted-list"><li>하나</li></ul><ul class="bulleted-list"><li>둘</li></ul>
      <ul class="to-do-list"><li><div class="checkbox checkbox-on"></div> <span class="to-do-children-checked">끝남</span></li></ul>
      <ul class="toggle"><li><details open=""><summary>펼치기</summary><p>속</p></details></li></ul>
      <figure class="callout"><div style="font-size:1.5em"><span class="icon">⚠️</span></div><div style="width:100%"><p>주의</p></div></figure>
      <figure class="image"><a href="%EC%84%A4%EA%B3%84%20${ID1}/diagram.png"><img src="%EC%84%A4%EA%B3%84%20${ID1}/diagram.png"></a><figcaption>그림 1</figcaption></figure>
      <figure class="equation"><div class="equation-container"><span class="katex-display"><span class="katex"><math><semantics><annotation encoding="application/x-tex">a+b</annotation></semantics></math></span></span></div></figure>
      <pre class="code"><code class="language-JavaScript">const a = 1;</code></pre>
      <table class="simple-table"><tbody><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></tbody></table>
      <div class="column-list"><div class="column"><p>왼쪽</p></div><div class="column"><p>오른쪽</p></div></div>
      <figure class="link-to-page"><a href="%EC%84%A4%EA%B3%84%20${ID1}/%ED%95%98%EC%9C%84%20${ID2}.html">하위</a></figure>
      <figure class="bookmark source"><a href="https://blog.example.com/post"><div class="bookmark-info"><div class="bookmark-text"><div class="bookmark-title">글 제목</div><div class="bookmark-description">설명</div></div></div></a></figure>
      <nav class="block-color-gray table_of_contents"></nav>
      <hr><blockquote>인용</blockquote>
    </div></article></body></html>`;

  it('converts Notion HTML blocks and extracts icon/cover', () => {
    const r = convert(html, {
      path: `설계 ${ID1}.html`,
      target: (p) =>
        p === `설계 ${ID1}/diagram.png` ? { kind: 'file', id: '33333333-3333-4333-8333-333333333333', name: 'diagram.png', size: 1, mime: 'image/png' }
          : p === `설계 ${ID1}/하위 ${ID2}.html` ? { kind: 'page', id: 'p-sub', title: '하위' } : null,
    }, 'html');
    expect(r.icon).toBe('📐');
    expect(r.coverPath).toBe(`설계 ${ID1}/cover.png`);
    expect(r.doc.content!.map((n) => n.type)).toEqual([
      'heading', 'paragraph', 'bulletList', 'taskList', 'toggle', 'callout', 'image', 'mathBlock', 'codeBlock', 'table', 'columns', 'pageLink', 'bookmark', 'tableOfContents', 'horizontalRule', 'blockquote',
    ]);
    const [, para, bullets, tasks, toggle, callout, image, math, code, table] = r.doc.content!;
    expect(para.content!.find((t) => t.text === '빨강')?.marks).toEqual([{ type: 'textColor', attrs: { color: 'red' } }]);
    expect(bullets.content).toHaveLength(2);
    expect(tasks.content![0].attrs?.checked).toBe(true);
    expect(toggle.attrs?.open).toBe(true);
    expect(callout.attrs?.emoji).toBe('⚠️');
    expect(image.attrs).toMatchObject({ fileId: '33333333-3333-4333-8333-333333333333', caption: '그림 1' });
    expect(math.attrs?.latex).toBe('a+b');
    expect(code.attrs?.language).toBe('javascript');
    // 칸 수가 다른 행은 빈 칸으로 채운다
    expect(table.content!.map((row) => row.content!.length)).toEqual([2, 2]);
  });
});

/** 작은 노션 내보내기 (Markdown & CSV) */
function markdownExport(): Zippable {
  const root = `팀 위키 ${ID1}`;
  return {
    [`${root}.md`]: enc(`# 팀 위키\n\n하위: [온보딩](${encodeURI(`${root}/온보딩 ${ID2}.md`)})\n\n[업무](${encodeURI(`${root}/업무 ${ID3}.csv`)})\n\n![로고](${encodeURI(`${root}/로고.png`)})`),
    [`${root}/온보딩 ${ID2}.md`]: enc(`# 온보딩\n\n[위키로](${encodeURI(`../팀 위키 ${ID1}.md`)})\n\n관련 항목: [출시 준비](${encodeURI(`업무 ${ID3}/출시 준비 ${ID4}.md`)})`),
    [`${root}/로고.png`]: PNG,
    [`${root}/참고 자료.pdf`]: enc('%PDF-1.4 fake'),
    [`${root}/업무 ${ID3}.csv`]: enc('Name,상태\nA,진행 중'),
    [`${root}/업무 ${ID3}_all.csv`]: enc('﻿Name,상태,마감,태그,완료\n출시 준비,Not started,"March 5, 2024","개발, 디자인",No\n회고,Done,2024/03/07,기획,Yes\n,In progress,,,No'),
    [`${root}/업무 ${ID3}/출시 준비 ${ID4}.md`]: enc('# 출시 준비\n\n상태: Not started\n마감: March 5, 2024\n\n체크리스트 본문\n\n![스크린샷](%EC%B6%9C%EC%8B%9C%20%EC%A4%80%EB%B9%84%20' + ID4 + '/shot.png)'),
    [`${root}/업무 ${ID3}/출시 준비 ${ID4}/shot.png`]: PNG,
    [`${root}/업무 ${ID3}/Untitled ${ID2}.md`]: enc('# Untitled\n\n제목 없는 행'),
    [`${root}/업무 ${ID3}/CSV에 없는 행 ${ID1}.md`]: enc('# CSV에 없는 행\n\n고아 본문'),
  };
}

describe('가져오기 계획', () => {
  it('builds the tree: pages, child DB (inline), row pages matched by title, owned files', async () => {
    const entries = await zipEntries(zipBlob({ 'Export-Part-1.zip': zipSync(markdownExport()) }));
    const plan = await buildPlan(entries);
    expect(plan.format).toBe('md');
    expect(plan.pages.map((p) => [p.title, p.parentKey ? 'child' : 'root'])).toEqual([['팀 위키', 'root'], ['온보딩', 'child']]);
    expect(plan.databases).toHaveLength(1);
    const db = plan.databases[0];
    expect(db).toMatchObject({ title: '업무', parentKey: `팀 위키 ${ID1}`, inline: true });
    expect(db.table.columns.map((c) => [c.name, c.type])).toEqual([['상태', 'STATUS'], ['마감', 'DATE'], ['태그', 'MULTI_SELECT'], ['완료', 'CHECKBOX']]);
    // 출시 준비 → 0행, Untitled → 빈 제목 행(2), CSV 에 없는 행 → 새 행(3)
    expect(plan.rowPages.map((r) => [r.title, r.rowIndex]).sort()).toEqual([['CSV에 없는 행', 3], ['Untitled', 2], ['출시 준비', 0]]);
    expect(db.records[4]).toEqual(['CSV에 없는 행']);
    const files = Object.fromEntries(plan.files.map((f) => [f.path.split('/').pop(), [f.ownerKey?.split('/').pop(), f.referenced]]));
    expect(files).toEqual({ '로고.png': [`팀 위키 ${ID1}`, true], '참고 자료.pdf': [`팀 위키 ${ID1}`, false], 'shot.png': [`출시 준비 ${ID4}`, true] });
    expect(plan.totals).toMatchObject({ pages: 2, databases: 1, rows: 4, rowPages: 3, files: 3 });
  });

  it('detects Notion HTML database pages and their row pages', async () => {
    const dbHtml = `<html><body><article class="page sans"><header><h1 class="page-title">작업</h1></header>
      <table class="collection-content"><thead><tr><th>이름</th><th>상태</th><th>완료</th><th>날짜</th></tr></thead><tbody>
      <tr><td class="cell-title"><a href="%EC%9E%91%EC%97%85%20${ID2}/%EC%B2%AB%20%EC%9E%91%EC%97%85%20${ID3}.html">첫 작업</a></td><td><span class="selected-value">Done</span></td><td><div class="checkbox checkbox-on"></div></td><td><time>@March 5, 2024</time></td></tr>
      </tbody></table></article></body></html>`;
    const row = `<html><body><article><header><h1 class="page-title">첫 작업</h1><table class="properties"><tr><th>상태</th><td>Done</td></tr></table></header><div class="page-body"><p>행 본문</p></div></article></body></html>`;
    const plan = await buildPlan([memoryEntry(`작업 ${ID2}.html`, dbHtml), memoryEntry(`작업 ${ID2}/첫 작업 ${ID3}.html`, row)]);
    expect(plan.format).toBe('html');
    expect(plan.pages).toHaveLength(0);
    expect(plan.databases[0].records).toEqual([['이름', '상태', '완료', '날짜'], ['첫 작업', 'Done', 'Yes', 'March 5, 2024']]);
    expect(plan.databases[0].table.columns.map((c) => c.type)).toEqual(['STATUS', 'CHECKBOX', 'DATE']);
    expect(plan.rowPages.map((r) => [r.title, r.rowIndex])).toEqual([['첫 작업', 0]]);
  });
});

/** 메모리 가짜 서버 */
function fakeApi() {
  let seq = 0;
  const id = (p: string) => `${p}-${++seq}`;
  const pages = new Map<string, { title: string; parentId?: string; icon?: string; content?: JSONNode; version: number; coverUrl?: string }>();
  const dbs = new Map<string, { name: string; parentPageId?: string; isInline?: boolean; props: { name: string; type: string; config?: Record<string, unknown> }[]; rows: { id: string; title: string; pageId?: string }[]; csv: string[] }>();
  const uploads: { name: string; pageId: string; type: string }[] = [];
  const api: ImportApi = {
    async createPage(b) {
      const pid = id('page');
      pages.set(pid, { ...b, version: 1 });
      return { id: pid, version: 1 };
    },
    async saveContent(pid, content, v) {
      const p = pages.get(pid)!;
      if (p.version !== v) throw new Error('version conflict');
      p.content = content;
      p.version += 1;
      return {};
    },
    async updatePage(pid, b) {
      Object.assign(pages.get(pid)!, b);
      return {};
    },
    async pageVersion(pid) {
      return pages.get(pid)!.version;
    },
    async createDatabase(b) {
      const did = id('db');
      dbs.set(did, { ...b, props: [], rows: [], csv: [] });
      return { id: did };
    },
    async createProperty(did, b) {
      dbs.get(did)!.props.push(b);
      return {};
    },
    async importCsv(did, csv) {
      const d = dbs.get(did)!;
      d.csv.push(csv);
      const rec = parseCsv(csv).slice(1);
      for (const r of rec) d.rows.push({ id: id('row'), title: r[0] ?? '' });
      return { imported: rec.length, failedRows: 0 };
    },
    async rowTitles(did) {
      return dbs.get(did)!.rows.map((r) => ({ id: r.id, title: r.title }));
    },
    async ensureRowPage(did, rowId) {
      const row = dbs.get(did)!.rows.find((r) => r.id === rowId)!;
      if (row.pageId) return { pageId: row.pageId, created: false };
      row.pageId = id('page');
      pages.set(row.pageId, { title: row.title, version: 1 });
      return { pageId: row.pageId, created: true };
    },
    async upload(file, pageId) {
      if (file.name.endsWith('.pdf')) throw new Error('파일 크기가 허용 한도(1MB)를 초과했습니다.');
      uploads.push({ name: file.name, pageId, type: file.type });
      const n = String(uploads.length).padStart(12, '0');
      return { id: `00000000-0000-4000-8000-${n}`, originalName: file.name, mimeType: file.type, detectedMime: file.type, size: file.size, url: '', scanStatus: 'CLEAN', downloadable: true };
    },
  };
  return { api, pages, dbs, uploads };
}

describe('가져오기 실행', () => {
  it('creates pages, typed DB properties, rows, row pages, uploads and rewrites links', async () => {
    const plan = await buildPlan(await zipEntries(zipBlob(markdownExport())));
    const fake = fakeApi();
    const phases = new Set<string>();
    const result = await runImport(plan, { parentId: 'parent-0', api: fake.api }, (p) => phases.add(p.phase));
    expect([...phases]).toEqual(['pages', 'databases', 'rowPages', 'content', 'done']);
    expect(result.cancelled).toBe(false);
    const byTitle = (t: string) => [...fake.pages.entries()].find(([, p]) => p.title === t)!;
    const [wikiId, wiki] = byTitle('팀 위키');
    const [onbId, onb] = byTitle('온보딩');
    expect(wiki.parentId).toBe('parent-0');
    expect(onb.parentId).toBe(wikiId);

    const [dbId, db] = [...fake.dbs.entries()][0];
    expect(db).toMatchObject({ name: '업무', parentPageId: wikiId, isInline: true });
    expect(db.props.map((p) => [p.name, p.type])).toEqual([['상태', 'STATUS'], ['마감', 'DATE'], ['태그', 'MULTI_SELECT'], ['완료', 'CHECKBOX']]);
    expect(db.props[0].config).toEqual({ options: [{ name: 'Not started', color: 'gray', group: 'todo' }, { name: 'Done', color: 'green', group: 'complete' }, { name: 'In progress', color: 'blue', group: 'in_progress' }] });
    expect(db.csv[0].split('\r\n')[1]).toBe('출시 준비,Not started,2024-03-05,"개발, 디자인",false');
    expect(db.rows.map((r) => r.title)).toEqual(['출시 준비', '회고', '', 'CSV에 없는 행']);
    expect(result.databases[0]).toMatchObject({ id: dbId, imported: 4, rowPages: 3 });

    // 위키 본문: 하위 페이지 링크 → /admin/docs, CSV 링크 → 인라인 DB, 이미지 → fileId, 미참조 PDF(실패) → 끝에 안내
    const wikiJson = JSON.stringify(wiki.content);
    expect(wikiJson).toContain(`/admin/docs/${onbId}`);
    expect(find(wiki.content!, 'inlineDatabase')[0].attrs?.databaseId).toBe(dbId);
    expect(find(wiki.content!, 'image')[0].attrs?.fileId).toMatch(/^00000000-/);
    expect(wikiJson).toContain('참고 자료.pdf');
    // 온보딩 → 위키 역링크 (한 줄 링크 = 페이지 링크 블록)
    expect(onb.content!.content![0]).toMatchObject({ type: 'pageLink', attrs: { pageId: wikiId } });

    // 행 본문: 속성 줄 제거, 이미지 업로드는 행 페이지 대상
    const row = db.rows[0];
    const rowPage = fake.pages.get(row.pageId!)!;
    expect(JSON.stringify(rowPage.content)).toContain('체크리스트 본문');
    expect(JSON.stringify(rowPage.content)).not.toContain('Not started');
    expect(fake.uploads.find((u) => u.name === 'shot.png')).toMatchObject({ pageId: row.pageId, type: 'image/png' });
    expect(fake.uploads.find((u) => u.name === '로고.png')?.pageId).toBe(wikiId);
    // 문서 → 행 본문 페이지 링크도 새 페이지로
    expect(JSON.stringify(onb.content)).toContain(`/admin/docs/${row.pageId}`);
    expect(JSON.stringify(fake.pages.get(db.rows[3].pageId!)!.content)).toContain('고아 본문');

    expect(result.files).toEqual({ uploaded: 2, failed: 1 });
    expect(result.failures.map((f) => f.item)).toEqual([`팀 위키 ${ID1}/참고 자료.pdf`]);
  });

  it('stops when cancelled and reports it', async () => {
    const plan = await buildPlan(await zipEntries(zipBlob(markdownExport())));
    const fake = fakeApi();
    const ctrl = new AbortController();
    const result = await runImport(plan, { api: fake.api, signal: ctrl.signal }, (p) => {
      if (p.phase === 'databases') ctrl.abort();
    });
    expect(result.cancelled).toBe(true);
    expect(fake.dbs.size).toBe(0);
    expect([...fake.pages.values()].every((p) => !p.content)).toBe(true);
  });
});

describe('실행 도우미', () => {
  it('retries throttled (429) requests only', async () => {
    let n = 0;
    await expect(withRetry(async () => {
      n += 1;
      if (n < 3) throw new ApiError(429, '요청이 너무 많습니다');
      return 'ok';
    }, 6, 1)).resolves.toBe('ok');
    expect(n).toBe(3);
    let m = 0;
    await expect(withRetry(async () => {
      m += 1;
      throw new ApiError(400, '잘못된 요청');
    }, 6, 1)).rejects.toThrow('잘못된 요청');
    expect(m).toBe(1);
  });

  it('splits big CSV uploads with the header repeated', () => {
    const rows = [['이름', '메모'], ...Array.from({ length: 4500 }, (_, i) => [`행 ${i}`, 'x'])];
    const chunks = csvChunks(rows);
    expect(chunks).toHaveLength(3);
    expect(chunks.every((c) => c.startsWith('이름,메모\r\n'))).toBe(true);
    expect(chunks.reduce((s, c) => s + parseCsv(c).length - 1, 0)).toBe(4500);
  });

  it('splits oversized documents by top-level blocks', () => {
    const para = (t: string): JSONNode => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
    const blocks = Array.from({ length: 10 }, (_, i) => para(`${i}`.repeat(100)));
    const groups = splitBlocks(blocks, 400);
    expect(groups.length).toBeGreaterThan(1);
    expect(groups.flat()).toHaveLength(10);
    expect(() => splitBlocks([para('x'.repeat(1000))], 400)).toThrow();
  });
});
