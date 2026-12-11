import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

test.describe.configure({ mode: 'serial' });

test('메신저: #전체 채널에 메시지·파일 보내기, 스레드 답글, 반응', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await loginAs(page);
  await page.getByRole('link', { name: '메신저' }).first().click();
  await expect(page.getByRole('heading', { name: '전체', exact: true })).toBeVisible();

  const box = page.getByLabel('메시지 입력');
  await box.fill('안녕하세요 E2E 메신저 테스트');
  await box.press('Enter');
  const log = page.getByRole('log', { name: '메시지 목록' });
  await expect(log.getByText('안녕하세요 E2E 메신저 테스트')).toBeVisible();

  // 파일 첨부
  await page.locator('input[type=file]').setInputFiles({ name: '회의록.txt', mimeType: 'text/plain', buffer: Buffer.from('회의 내용') });
  await expect(page.getByText('회의록.txt').first()).toBeVisible();
  await box.fill('회의록 공유합니다');
  await box.press('Enter');
  await expect(log.getByRole('link', { name: /회의록\.txt/ })).toBeVisible();

  // 반응 + 스레드
  const msg = log.locator('[id^="msg-"]').filter({ hasText: '안녕하세요 E2E 메신저 테스트' });
  await msg.hover();
  await msg.getByRole('button', { name: '👍 반응' }).click();
  await expect(msg.getByRole('button', { name: /👍 반응 1명/ })).toBeVisible();
  await msg.hover();
  await msg.getByRole('button', { name: '스레드에 답글' }).click();
  const panel = page.getByRole('complementary', { name: '보조 패널' });
  await panel.getByLabel('메시지 입력').fill('스레드 답글입니다');
  await panel.getByLabel('메시지 입력').press('Enter');
  await expect(panel.locator('[id^="msg-"]').filter({ hasText: '스레드 답글입니다' })).toBeVisible({ timeout: 15_000 });
  await expect(msg.getByRole('button', { name: '답글 1개' })).toBeVisible();
  await page.screenshot({ path: 'test-results/messenger-desktop.png' });
  expect(errors).toEqual([]);
});

test('메신저: 나에게 1:1 메모와 메시지 검색', async ({ page }) => {
  await loginAs(page);
  await page.goto('/admin/messenger');
  await page.getByRole('button', { name: '새 대화' }).click();
  await page.getByRole('menuitem', { name: '1:1 대화' }).click();
  await page.getByRole('button', { name: '대화할 사람' }).click();
  await page.getByRole('option').first().click();
  await page.getByRole('button', { name: '대화 시작' }).click();
  await expect(page.getByText(/두 사람만 볼 수 있는 1:1 대화/)).toBeVisible();
  await page.getByLabel('메시지 입력').fill('나에게 메모 검색키워드');
  await page.getByLabel('메시지 입력').press('Enter');
  await page.getByLabel('대화 찾기 또는 메시지 검색').fill('검색키워드');
  await page.getByLabel('대화 찾기 또는 메시지 검색').press('Enter');
  await expect(page.getByRole('complementary', { name: '대화 목록' }).getByText('나에게 메모 검색키워드')).toBeVisible();
});
