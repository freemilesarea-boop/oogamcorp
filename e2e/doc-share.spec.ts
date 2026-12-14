import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

async function createDoc(page: import('@playwright/test').Page, title: string, text: string) {
  const created = await apiAs(page, 'POST', '/documents', { title });
  expect(created.status).toBe(201);
  const id = created.body.id as string;
  const saved = await apiAs(page, 'PUT', `/documents/${id}/content`, {
    baseVersion: created.body.version ?? 1,
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] },
  });
  expect(saved.status).toBeLessThan(300);
  return id;
}

test('웹 공유 링크: 공개 → 새 브라우저에서 열람 → 해제 후 404', async ({ page, browser }) => {
  await loginAs(page);
  const id = await createDoc(page, 'E2E 공개 문서', '외부에 공개되는 본문입니다.');
  await page.goto(`/admin/docs/${id}`);
  await expect(page.locator('.ProseMirror').first()).toContainText('외부에 공개되는 본문입니다.');

  await page.getByRole('button', { name: '공유' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('switch', { name: '웹에 공개' }).click();
  const urlInput = dialog.getByTestId('public-link-url');
  await expect(urlInput).toHaveValue(/\/s\/[A-Za-z0-9_-]+$/);
  const url = await urlInput.inputValue();
  const path = new URL(url).pathname;

  // 로그인하지 않은 새 컨텍스트에서 읽기 전용으로 열린다
  const ctx = await browser.newContext();
  const guest = await ctx.newPage();
  const res = await guest.goto(path);
  expect(res?.status()).toBe(200);
  expect(res?.headers()['x-robots-tag']).toContain('noindex');
  await expect(guest.getByTestId('shared-content')).toContainText('외부에 공개되는 본문입니다.');
  await expect(guest.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(guest.locator('.ProseMirror')).toHaveCount(0);

  // 공개 해제 → 즉시 404
  await dialog.getByRole('switch', { name: '웹에 공개' }).click();
  await expect(urlInput).toHaveCount(0);
  const after = await guest.goto(path);
  expect(after?.status()).toBe(404);
  await ctx.close();
});

test('페이지 잠금: 잠그면 편집할 수 없고 해제하면 다시 편집된다', async ({ page }) => {
  await loginAs(page);
  const id = await createDoc(page, 'E2E 잠금 문서', '잠글 본문');
  await page.goto(`/admin/docs/${id}`);
  const editor = page.locator('.ProseMirror').first();
  await expect(editor).toContainText('잠글 본문');
  await expect(editor).toHaveAttribute('contenteditable', 'true');

  await page.getByRole('button', { name: '문서 메뉴', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: '페이지 잠금' }).click();
  await expect(page.getByTestId('page-locked')).toBeVisible();
  await expect(editor).toHaveAttribute('contenteditable', 'false');
  // 서버도 잠금을 강제한다
  const blocked = await apiAs(page, 'PATCH', `/documents/${id}`, { title: '잠금 우회' });
  expect(blocked.status).toBe(403);

  await page.getByTestId('page-locked').getByRole('button', { name: '잠금 해제' }).click();
  await expect(page.getByTestId('page-locked')).toHaveCount(0);
  await expect(editor).toHaveAttribute('contenteditable', 'true');
});

test('선택 영역 댓글: 텍스트를 선택해 댓글을 달면 하이라이트와 스레드가 생긴다', async ({ page }) => {
  await loginAs(page);
  const id = await createDoc(page, 'E2E 인라인 댓글', '검토가 필요한 문장입니다.');
  await page.goto(`/admin/docs/${id}`);
  const editor = page.locator('.ProseMirror').first();
  await expect(editor).toContainText('검토가 필요한 문장입니다.');
  await editor.getByText('검토가 필요한 문장입니다.').click({ clickCount: 3 });

  await page.getByTestId('inline-comment-button').click();
  const pop = page.getByRole('dialog', { name: '선택 영역에 댓글' });
  await pop.getByRole('combobox').fill('이 문장 다시 봐 주세요');
  await pop.getByRole('button', { name: '댓글', exact: true }).click();
  await expect(pop).toHaveCount(0);

  await expect(editor.locator('span.inline-comment[data-comment-id]')).toHaveCount(1);
  const panel = page.getByRole('complementary', { name: '댓글' });
  await expect(panel.getByText('이 문장 다시 봐 주세요')).toBeVisible();
  await expect(panel.getByText('검토가 필요한 문장입니다.').first()).toBeVisible();

  // 마크가 본문에 저장되어 새로 고침 후에도 유지된다
  await expect(page.getByText(/저장됨/)).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(page.locator('.ProseMirror').first().locator('span.inline-comment[data-comment-id]')).toHaveCount(1);
});
