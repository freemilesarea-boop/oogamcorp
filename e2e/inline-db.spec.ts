import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/**
 * 문서 안 데이터베이스: 슬래시 메뉴 → 인라인 표 DB → 행 추가 → 행 페이지 본문 작성 → OR 그룹 필터
 */
test('인라인 데이터베이스: 행 추가, 행 페이지 본문, OR 그룹 필터', async ({ page }) => {
  await loginAs(page);
  const created = await apiAs(page, 'POST', '/documents', { title: 'E2E 인라인 DB 문서' });
  expect(created.status).toBe(201);
  const pageId = created.body.id as string;
  await page.goto(`/admin/docs/${pageId}`);

  // 슬래시 메뉴로 인라인 표 데이터베이스 삽입
  const editor = page.locator('.ProseMirror').first();
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.type('/데이터베이스');
  await page.getByRole('option', { name: /표 데이터베이스\(인라인\)/ }).click();
  const block = page.locator('[data-type="inline-database"]').first();
  await expect(block.getByRole('link', { name: '제목 없는 데이터베이스' })).toBeVisible({ timeout: 15_000 });

  // 데이터베이스는 문서 소속으로 만들어진다
  const dbs = await apiAs(page, 'GET', '/databases?pageSize=100');
  const db = (dbs.body.items as { id: string; name: string }[]).find((d) => d.name === '제목 없는 데이터베이스')!;
  const detail = await apiAs(page, 'GET', `/databases/${db.id}`);
  expect(detail.body.parentPageId).toBe(pageId);
  expect(detail.body.isInline).toBe(true);

  // 행 3개 추가 (새 항목 → 사이드 피크에서 제목 입력)
  const titles = ['디자인 시안', '개발 착수', '세미나 준비'];
  for (const t of titles) {
    await block.getByRole('button', { name: '새 항목' }).click();
    const peek = page.getByRole('dialog', { name: '행 페이지' });
    await expect(peek).toBeVisible();
    await peek.getByRole('button', { name: '제목 없음' }).first().click();
    await page.keyboard.type(t);
    await page.keyboard.press('Enter');
    await expect(peek.getByRole('button', { name: t })).toBeVisible();
    if (t === titles[0]) {
      // 행 페이지 본문 작성 (문서 모델 재사용)
      const body = peek.locator('.ProseMirror');
      await expect(body).toBeVisible({ timeout: 15_000 });
      await body.click();
      await page.keyboard.type('행 본문 메모입니다.');
      await expect(body).toContainText('행 본문 메모입니다.');
    }
    await peek.getByRole('button', { name: '닫기' }).first().click();
    await expect(peek).toBeHidden();
  }
  for (const t of titles) await expect(block.getByText(t, { exact: true })).toBeVisible();

  // 첫 행을 전체 페이지로 열어 본문이 저장되었는지 확인
  const rows = await apiAs(page, 'GET', `/databases/${db.id}/rows`);
  const firstId = (rows.body.items as { id: string; cells: Record<string, unknown> }[]).find((r) => Object.values(r.cells).includes(titles[0]))!.id;
  const first = (await apiAs(page, 'GET', `/databases/${db.id}/rows/${firstId}`)).body as { id: string; pageId: string | null };
  expect(first.pageId).toBeTruthy();
  await expect.poll(async () => JSON.stringify((await apiAs(page, 'GET', `/documents/${first.pageId}`)).body.content ?? ''), { timeout: 20_000 }).toContain('행 본문 메모입니다.');
  await page.goto(`/admin/databases/${db.id}/rows/${first.id}`);
  await expect(page.getByRole('button', { name: titles[0] })).toBeVisible();
  await expect(page.locator('.ProseMirror').first()).toContainText('행 본문 메모입니다.', { timeout: 15_000 });

  // 문서로 돌아가 OR 그룹 필터: 제목에 '디자인' 포함 OR '세미나' 포함
  await page.goto(`/admin/docs/${pageId}`);
  const block2 = page.locator('[data-type="inline-database"]').first();
  await expect(block2.getByText(titles[1], { exact: true })).toBeVisible({ timeout: 15_000 });
  await block2.getByRole('button', { name: '필터' }).click();
  await page.getByRole('button', { name: '필터 그룹 추가' }).click();
  const group = page.getByRole('group', { name: '필터 그룹' });
  await group.getByRole('button', { name: '조건 추가' }).click();
  await group.getByLabel('그룹 조건 결합').selectOption('or');
  const values = group.getByLabel('값');
  await values.nth(0).fill('디자인');
  await values.nth(1).fill('세미나');
  await page.keyboard.press('Escape');
  await expect(block2.getByText(titles[1], { exact: true })).toBeHidden({ timeout: 10_000 });
  await expect(block2.getByText(titles[0], { exact: true })).toBeVisible();
  await expect(block2.getByText(titles[2], { exact: true })).toBeVisible();
});
