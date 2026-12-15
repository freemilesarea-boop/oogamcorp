import { expect, test, type Page } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 15단계: 날짜 멘션·리마인더, 버튼 블록, 동기화 블록, 구독 버튼, 팀스페이스 */

async function openNewDoc(page: Page, title: string) {
  await loginAs(page);
  const created = await apiAs(page, 'POST', '/documents', { title });
  expect(created.status).toBe(201);
  await page.goto(`/admin/docs/${created.body.id}`);
  const editor = page.locator('.ProseMirror').first();
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await editor.click();
  return { editor, id: created.body.id as string };
}

async function slash(page: Page, query: string) {
  await page.keyboard.type(`/${query}`);
  const menu = page.getByRole('listbox', { name: '블록 선택' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
}

test('@리마인더 → 저장 → 내 리마인더, 버튼으로 할 일 넣기, 동기화 블록 만들기', async ({ page }) => {
  const { editor, id } = await openNewDoc(page, 'E2E 15단계');

  await page.keyboard.type('마감 @리마인더');
  const menu = page.getByRole('listbox', { name: '사람·문서·날짜 언급' });
  await expect(menu).toContainText('리마인더');
  await page.keyboard.press('Enter');
  const chip = editor.locator('button.date-mention');
  await expect(chip).toHaveCount(1);
  await expect(chip).toContainText('09:00');
  await page.keyboard.press('Enter');

  await slash(page, '버튼');
  const btn = editor.getByRole('button', { name: /할 일 추가/ });
  await expect(btn).toBeVisible();
  await btn.click();
  await expect(editor.locator('ul[data-type="taskList"]')).toHaveCount(1);

  await expect(page.getByText(/저장됨/)).toBeVisible({ timeout: 15_000 });
  const mine = await apiAs(page, 'GET', '/documents/reminders/mine');
  expect(mine.body.some((r: { page: { id: string } }) => r.page.id === id)).toBe(true);

  await editor.locator(':scope > p').last().click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await slash(page, '동기화');
  const synced = editor.locator('.synced-block');
  await expect(synced).toHaveCount(1);
  await expect(synced.getByRole('button', { name: /복사/ })).toBeVisible();
  await expect(synced.locator('.synced-inner-prose')).toHaveAttribute('contenteditable', 'true', { timeout: 10_000 });

  // 구독 버튼
  await page.getByRole('button', { name: '변경 알림 받기' }).click();
  await expect(page.getByRole('button', { name: '변경 알림 끄기' })).toBeVisible();

  await page.waitForTimeout(2000);
  await page.reload();
  const after = page.locator('.ProseMirror').first();
  await expect(after.locator('button.date-mention')).toHaveCount(1);
  await expect(after.locator('.synced-block')).toHaveCount(1);
  await expect(after.getByRole('button', { name: /할 일 추가/ })).toBeVisible();
});

test('팀스페이스 만들기 → 사이드바에 표시', async ({ page }) => {
  await loginAs(page);
  await page.goto('/admin/docs');
  await page.getByRole('button', { name: /팀스페이스 만들기/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/이름/).first().fill('E2E 팀스페이스');
  await dialog.getByRole('button', { name: /만들기/ }).last().click();
  await expect(page.getByText('E2E 팀스페이스').first()).toBeVisible();
});
