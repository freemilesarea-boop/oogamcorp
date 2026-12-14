import { crc32 } from 'node:zlib';
import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 1×1 PNG */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const ID1 = '0123456789abcdef0123456789abcdef';
const ID2 = 'fedcba9876543210fedcba9876543210';
const ID3 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const ID4 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

/** 무압축 ZIP (UTF-8 이름) — 노션 내보내기 흉내 */
function zip(files: Record<string, Buffer | string>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, raw] of Object.entries(files)) {
    const data = typeof raw === 'string' ? Buffer.from(raw, 'utf8') : raw;
    const n = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0x800, 8);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(n.length, 28);
    cen.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    central.push(cen, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test('노션 가져오기: 페이지·하위 페이지·이미지·데이터베이스(행 본문 포함)를 고른 문서 아래로 옮긴다', async ({ page }) => {
  await loginAs(page);
  const parent = await apiAs(page, 'POST', '/documents', { title: 'E2E 노션 가져오기 위치' });
  expect(parent.status).toBe(201);

  const root = `팀 위키 ${ID1}`;
  const enc = (p: string) => encodeURI(p);
  const inner = zip({
    [`${root}.md`]: `# 팀 위키\n\n<aside>\n💡 노션에서 옮긴 위키\n</aside>\n\n[온보딩](${enc(`${root}/온보딩 ${ID2}.md`)})\n\n[업무](${enc(`${root}/업무 ${ID3}.csv`)})\n\n![로고](${enc(`${root}/로고 이미지.png`)})`,
    [`${root}/온보딩 ${ID2}.md`]: `# 온보딩\n\n- [x] 계정 만들기\n- [ ] 노트북 받기\n\n돌아가기: [팀 위키](${enc(`../팀 위키 ${ID1}.md`)})`,
    [`${root}/로고 이미지.png`]: PNG,
    [`${root}/업무 ${ID3}_all.csv`]: '﻿Name,상태,마감,완료\n출시 준비,In progress,"March 5, 2024",No\n회고,Done,2024/03/07,Yes\n',
    [`${root}/업무 ${ID3}/출시 준비 ${ID4}.md`]: '# 출시 준비\n\n상태: In progress\n마감: March 5, 2024\n\n행 본문: 체크리스트 정리',
  });
  const exportZip = zip({ 'Export-e2e-Part-1.zip': inner });

  await page.goto('/admin/docs');
  await page.getByRole('button', { name: '노션에서 가져오기' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('notion-import-input').setInputFiles({ name: 'Export-e2e.zip', mimeType: 'application/zip', buffer: exportZip });

  const summary = dialog.getByTestId('notion-import-summary');
  await expect(summary).toBeVisible();
  await expect(summary).toContainText('문서2');
  await expect(summary).toContainText('데이터베이스1');
  await expect(summary).toContainText('첨부 파일1');
  await dialog.getByLabel('가져올 위치').selectOption(parent.body.id);
  await dialog.getByRole('button', { name: '가져오기 시작' }).click();

  const report = dialog.getByTestId('notion-import-report');
  await expect(report).toBeVisible({ timeout: 60_000 });
  await expect(report).toContainText('완료');
  await expect(report.getByRole('alert')).toHaveCount(0);

  // 트리: 위치 문서 → 팀 위키 → 온보딩 (+ 업무 데이터베이스)
  const tree = await apiAs(page, 'GET', '/documents/tree');
  type Node = { id: string; title: string; kind?: string; children: Node[] };
  const findNode = (nodes: Node[], title: string): Node | undefined => {
    for (const n of nodes) {
      if (n.title === title) return n;
      const c = findNode(n.children ?? [], title);
      if (c) return c;
    }
    return undefined;
  };
  const host = findNode(tree.body.items, 'E2E 노션 가져오기 위치')!;
  const wiki = host.children.find((c) => c.title === '팀 위키')!;
  expect(wiki).toBeTruthy();
  const onboarding = wiki.children.find((c) => c.title === '온보딩')!;
  expect(onboarding).toBeTruthy();

  // 위키 본문: 콜아웃, 하위 페이지 링크, 인라인 DB, 업로드된 이미지
  const wikiDoc = await apiAs(page, 'GET', `/documents/${wiki.id}`);
  const blocks = wikiDoc.body.content.content as { type: string; attrs?: Record<string, unknown> }[];
  expect(blocks.map((b) => b.type)).toEqual(['callout', 'pageLink', 'inlineDatabase', 'image']);
  expect(blocks[1].attrs?.pageId).toBe(onboarding.id);
  const dbId = blocks[2].attrs?.databaseId as string;
  expect(blocks[3].attrs?.fileId).toMatch(/^[0-9a-f-]{36}$/);

  // 데이터베이스: 속성 타입 추론 + 행 + 행 본문
  const db = await apiAs(page, 'GET', `/databases/${dbId}`);
  expect(db.body.parentPageId).toBe(wiki.id);
  const types = Object.fromEntries((db.body.properties as { name: string; type: string }[]).map((p) => [p.name, p.type]));
  expect(types).toMatchObject({ 이름: 'TITLE', 상태: 'STATUS', 마감: 'DATE', 완료: 'CHECKBOX' });
  const rows = await apiAs(page, 'GET', `/databases/${dbId}/rows?pageSize=50`);
  expect(rows.body.total).toBe(2);
  const titleId = (db.body.properties as { id: string; type: string }[]).find((p) => p.type === 'TITLE')!.id;
  const launch = (rows.body.items as { id: string; pageId?: string | null; cells: Record<string, unknown> }[]).find((r) => r.cells[titleId] === '출시 준비')!;
  const rowPage = await apiAs(page, 'POST', `/databases/${dbId}/rows/${launch.id}/page`, {});
  const rowDoc = await apiAs(page, 'GET', `/documents/${rowPage.body.pageId}`);
  const rowText = JSON.stringify(rowDoc.body.content);
  expect(rowText).toContain('행 본문: 체크리스트 정리');
  expect(rowText).not.toContain('마감:');

  // 화면: 위키 문서에 이미지가 보이고, 링크 페이지를 누르면 온보딩으로
  await page.goto(`/admin/docs/${wiki.id}`);
  const editor = page.locator('.ProseMirror').first();
  await expect(editor.locator('[data-type="image-block"] img')).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => editor.locator('[data-type="image-block"] img').evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(1);
  await expect(editor.locator('[data-type="callout"]')).toContainText('노션에서 옮긴 위키');
  await expect(editor).toContainText('출시 준비');
  await page.goto(`/admin/docs/${onboarding.id}`);
  await expect(page.locator('.ProseMirror').first().locator('ul[data-type="taskList"] li')).toHaveCount(2);
});
