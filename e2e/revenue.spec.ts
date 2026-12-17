import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

// start-api.sh 가 E2E DB 안에 srr.kr 자리의 가짜 매출 피드(강의 2건 중 1건 취소, 멤버십 1건)를 만든다
test('총 매출: 서비스 결제를 다시 읽어 합계·서비스별·분류별·내역을 보여 준다', async ({ page }) => {
  await loginAs(page);
  await page.goto('/admin/finance/revenue');
  await expect(page.getByRole('heading', { name: '총 매출' })).toBeVisible();
  await expect(page.getByTestId('revenue-source-DEUDDA')).toContainText('연결 전');

  await page.getByRole('button', { name: '지금 다시 읽기' }).click();
  await expect(page.getByText('1개 서비스에서 결제 3건을 다시 읽었습니다.')).toBeVisible();

  // 550,000(강의) + 29,000(멤버십) — 취소된 강의 1건은 빠진다
  await expect(page.getByTestId('revenue-net')).toHaveText('₩579,000');
  const srr = page.getByTestId('revenue-source-SRR');
  await expect(srr).toContainText('₩579,000');
  await expect(srr).toContainText('읽음');
  await expect(srr).toContainText('환불 ₩550,000');

  await expect(page.getByRole('cell', { name: 'AI 음원 수익화 강의 8기' }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: '멤버십', exact: true }).first()).toBeVisible();

  // 결제 내역: 분류로 거르기
  await page.getByLabel('분류').selectOption('강의');
  const list = page.getByTestId('revenue-entries');
  await expect(list.getByText('취소', { exact: true })).toBeVisible();
  await expect(list.locator('tbody tr')).toHaveCount(2);
  await expect(list.locator('tbody tr').filter({ hasText: '커뮤니티' })).toHaveCount(0);

  // 다시 읽어도 같은 결제가 두 번 세어지지 않는다
  await page.getByRole('button', { name: '지금 다시 읽기' }).click();
  await expect(page.getByText('1개 서비스에서 결제 3건을 다시 읽었습니다.').first()).toBeVisible();
  await expect(page.getByTestId('revenue-net')).toHaveText('₩579,000');
});
