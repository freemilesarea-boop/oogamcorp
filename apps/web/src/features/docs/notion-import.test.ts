// @vitest-environment happy-dom
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { cleanTitle, markdownToDoc, planImport, retitleCsv } from './notion-import';

const enc = (s: string) => strToU8(s);

describe('notion import', () => {
  it('cleans Notion export names', () => {
    expect(cleanTitle('회의록 0123456789abcdef0123456789abcdef.md')).toBe('회의록');
    expect(cleanTitle('업무 DB 0123456789abcdef0123456789abcdef_all.csv')).toBe('업무 DB');
    expect(cleanTitle('plain.md')).toBe('plain');
  });

  it('builds a page tree from a Notion export, prefers _all.csv and skips DB row pages', () => {
    const id = '0123456789abcdef0123456789abcdef';
    const id2 = 'fedcba9876543210fedcba9876543210';
    const inner = zipSync({
      [`팀 위키 ${id}.md`]: enc('# 팀 위키\n본문'),
      [`팀 위키 ${id}/온보딩 ${id2}.md`]: enc('# 온보딩\n- [ ] 노트북 받기\n- [x] 계정 만들기'),
      [`팀 위키 ${id}/업무 ${id2}.csv`]: enc('Name,상태\nA,진행'),
      [`팀 위키 ${id}/업무 ${id2}_all.csv`]: enc('Name,상태\nA,진행\nB,완료'),
      [`팀 위키 ${id}/업무 ${id2}/A ${id}.md`]: enc('# A\n행 본문'),
      [`팀 위키 ${id}/logo.png`]: new Uint8Array([1, 2, 3]),
    });
    const unz = Object.entries(unzipSync(inner)).map(([path, data]) => ({ path, data }));
    const plan = planImport(unz);
    expect(plan.docs.map((d) => [d.title, d.parentKey ? 'child' : 'root'])).toEqual([['팀 위키', 'root'], ['온보딩', 'child']]);
    expect(plan.databases).toHaveLength(1);
    expect(plan.databases[0].title).toBe('업무');
    expect(plan.databases[0].csv).toContain('B,완료');
    expect(plan.skipped).toMatchObject({ images: 1, rowPages: 1 });
  });

  it('converts markdown to Tiptap JSON with tasks, tables and no duplicate title', () => {
    const doc = markdownToDoc('# 온보딩\n\n## 준비물\n\n- [ ] 노트북\n- [x] 계정\n\n| 항목 | 담당 |\n| --- | --- |\n| 장비 | 민서 |\n\n![로고](logo.png)\n\n[다른 페이지](other%20abc.md)', '온보딩') as { content: { type: string; attrs?: Record<string, unknown>; content?: unknown[] }[] };
    const types = doc.content.map((n) => n.type);
    expect(types[0]).toBe('heading');
    expect(JSON.stringify(doc)).not.toContain('"온보딩"');
    expect(types).toContain('taskList');
    expect(types).toContain('table');
    const task = doc.content.find((n) => n.type === 'taskList')!;
    expect(JSON.stringify(task)).toContain('"checked":true');
    expect(JSON.stringify(doc)).toContain('이미지: 로고');
    expect(JSON.stringify(doc)).toContain('다른 페이지');
    expect(JSON.stringify(doc)).not.toContain('abc.md');
  });

  it('retitles the first CSV column to the title property', () => {
    expect(retitleCsv('Name,상태\nA,진행')).toBe('이름,상태\nA,진행');
    expect(retitleCsv('"Na""me, x",상태\nA,진행')).toBe('이름,상태\nA,진행');
  });
});
