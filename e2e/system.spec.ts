import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

test('시스템 상태: 대표가 요약 카드·오류 목록·예약 작업을 본다', async ({ page }) => {
  await loginAs(page);
  // 브라우저 오류 보고 (같은 출처 POST) → 시스템 상태의 화면 오류로 집계
  const status = await page.evaluate(async () => {
    const r = await fetch('/api/v1/monitoring/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ message: 'E2E 스모크 화면 오류', route: '/admin/e2e?x=1', kind: 'error' }),
    });
    return r.status;
  });
  expect(status).toBe(204);

  await page.goto('/admin/system');
  await expect(page.getByRole('heading', { name: '시스템 상태' })).toBeVisible();
  await expect(page.getByTestId('system-card')).toHaveCount(4);
  await expect(page.getByText('24시간 오류')).toBeVisible();
  await expect(page.getByText('예약 작업').first()).toBeVisible();

  // 오류 목록 → 상세 → 해결 처리
  await page.getByRole('combobox', { name: '발생 위치' }).selectOption('WEB');
  const row = page.getByRole('button', { name: 'E2E 스모크 화면 오류' });
  await expect(row).toBeVisible();
  await row.click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByText('/admin/e2e', { exact: true }).first()).toBeVisible();
  await drawer.getByRole('button', { name: '해결' }).click();
  await expect(page.getByText(/해결 처리했습니다/)).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: '예약 작업' }).click();
  await expect(page.getByText('아침 업무 요약 알림 · 모니터링 데이터 정리')).toBeVisible();
});
