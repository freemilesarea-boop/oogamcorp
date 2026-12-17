import { expect, test, type Page } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 워크스페이스 문서 토글: 토글 아래에도 자유롭게 쓰기 + 토글 제목 크게·중간·작게 (노션처럼) */

async function openNewDoc(page: Page, title: string) {
  await loginAs(page);
  const created = await apiAs(page, 'POST', '/documents', { title });
  expect(created.status).toBe(201);
  await page.goto(`/admin/docs/${created.body.id}`);
  const editor = page.locator('.ProseMirror').first();
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await editor.click();
  return editor;
}

async function slash(page: Page, query: string, pick?: string) {
  await page.keyboard.type(`/${query}`);
  const menu = page.getByRole('listbox', { name: '블록 선택' });
  await expect(menu).toBeVisible();
  if (pick) await menu.getByRole('option', { name: new RegExp(pick) }).first().click();
  else await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
}

test('토글 아래에 글쓰기: 빈 곳 클릭·↓·Enter 두 번·Shift+Tab/Tab, 새로고침 후 유지', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  const editor = await openNewDoc(page, 'E2E 토글 자유도');

  // 문서 첫 블록을 토글로 → 토글이 문서의 마지막 블록
  await slash(page, '토글');
  await page.keyboard.type('회의 안건');
  await page.keyboard.press('Enter'); // 본문으로
  await page.keyboard.type('안건 1');
  const toggle = editor.locator(':scope > [data-type="toggle"]');
  await expect(toggle).toHaveCount(1);
  // 토글을 넣으면 제목부터 쓰고, Enter 로 본문에 들어간다
  await expect(toggle.locator('[data-type="toggle-summary"]')).toHaveText('회의 안건');
  await expect(toggle.locator('[data-type="toggle-content"]')).toHaveText('안건 1');
  await expect(editor.locator(':scope > p')).toHaveCount(0);

  // ① 토글 아래 빈 곳 클릭 → 토글 밖 새 줄
  const box = (await toggle.boundingBox())!;
  await page.mouse.click(box.x + 40, box.y + box.height + 60);
  await page.keyboard.type('토글 아래 첫 줄');
  await expect(editor.locator(':scope > p').last()).toHaveText('토글 아래 첫 줄');

  // ② 토글 본문 끝에서 ↓ (문서 끝 토글) → 아래 새 줄
  await page.keyboard.press('Enter');
  await slash(page, '토글');
  await page.keyboard.type('두 번째 토글');
  await page.keyboard.press('Enter');
  await page.keyboard.type('내용');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('↓ 로 나온 줄');
  await expect(editor.locator(':scope > p').last()).toHaveText('↓ 로 나온 줄');

  // ③ 토글 본문 마지막 빈 줄에서 Enter → 토글 밖
  await page.keyboard.press('Enter');
  await slash(page, '토글');
  await page.keyboard.type('세 번째');
  await page.keyboard.press('Enter');
  await page.keyboard.type('a');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Enter 로 나온 줄');
  await expect(editor.locator(':scope > p').last()).toHaveText('Enter 로 나온 줄');

  // ④ Tab → 바로 위 토글 안으로, Shift+Tab → 다시 밖으로
  await page.keyboard.press('Tab');
  const third = editor.locator(':scope > [data-type="toggle"]').nth(2);
  await expect(third.locator('[data-type="toggle-content"] > p').last()).toHaveText('Enter 로 나온 줄');
  await page.keyboard.press('Shift+Tab');
  await expect(editor.locator(':scope > p').last()).toHaveText('Enter 로 나온 줄');

  // ⑤ 빈 토글 제목에서 Enter → 일반 글로
  await page.keyboard.press('Enter');
  await slash(page, '토글');
  await expect(editor.locator(':scope > [data-type="toggle"]')).toHaveCount(4);
  await page.keyboard.press('Enter');
  await expect(editor.locator(':scope > [data-type="toggle"]')).toHaveCount(3);
  await page.keyboard.type('그냥 글');
  await expect(editor.locator(':scope > p').last()).toHaveText('그냥 글');

  await expect(page.getByText(/저장됨/)).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await page.reload();
  const after = page.locator('.ProseMirror').first();
  await expect(after.locator(':scope > [data-type="toggle"]')).toHaveCount(3);
  await expect(after).toContainText('토글 아래 첫 줄');
  await expect(after).toContainText('↓ 로 나온 줄');
  await expect(after).toContainText('Enter 로 나온 줄');
  await page.screenshot({ path: 'test-results/docs-toggle-below.png' });
  expect(errors).toEqual([]);
});

test('토글 제목 1·2·3 (크게·중간·작게) 슬래시·블록 전환, 새로고침 후 유지', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const editor = await openNewDoc(page, 'E2E 토글 크기');
  for (const [q, label] of [['토글 제목 1', '크게'], ['토글 제목 2', '중간'], ['토글 제목 3', '작게']] as const) {
    await slash(page, '토글', q);
    await page.keyboard.type(`${label} 토글`);
    await page.keyboard.press('Enter');
    await page.keyboard.type(`${label} 내용`);
    await page.keyboard.press('ArrowDown');
  }
  const toggles = editor.locator(':scope > [data-type="toggle"]');
  await expect(toggles).toHaveCount(3);
  const size = (i: number) => toggles.nth(i).locator('[data-type="toggle-summary"]').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const [big, mid, small] = [await size(0), await size(1), await size(2)];
  const base = await editor.locator(':scope > p').last().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(big).toBeGreaterThan(mid);
  expect(mid).toBeGreaterThan(small);
  expect(small).toBeGreaterThan(base);
  await expect(toggles.nth(0)).toHaveAttribute('data-level', '1');
  await expect(toggles.nth(0).locator('[data-type="toggle-summary"]')).toHaveText('크게 토글');

  await expect(page.getByText(/저장됨/)).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await page.reload();
  const after = page.locator('.ProseMirror').first().locator(':scope > [data-type="toggle"]');
  await expect(after).toHaveCount(3);
  await expect(after.nth(0)).toHaveAttribute('data-level', '1');
  await expect(after.nth(1)).toHaveAttribute('data-level', '2');
  await expect(after.nth(2)).toHaveAttribute('data-level', '3');
  await page.screenshot({ path: 'test-results/docs-toggle-sizes.png' });
});
