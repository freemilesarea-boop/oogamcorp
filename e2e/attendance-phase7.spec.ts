import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

test('근태 고도화: 지난 달 마감 → 마감됨 표시, 급여 엑셀 버튼, 연차 촉진 탭', async ({ page }) => {
  await loginAs(page);
  page.on('dialog', (d) => void d.accept());
  await page.goto('/admin/attendance?tab=team');
  await expect(page.getByRole('heading', { name: '월별 리포트' })).toBeVisible();
  await expect(page.getByRole('link', { name: /급여용 엑셀/ })).toBeVisible();
  await page.getByRole('button', { name: '이전 달' }).last().click();
  const close = await apiAs(page, 'GET', '/attendance/team/month?month=' + (await prevMonth(page)));
  if (!close.body.close.closed) {
    await page.getByRole('button', { name: '월 마감' }).click();
    await expect(page.getByText(/근태를 마감했습니다/)).toBeVisible();
  }
  await expect(page.getByText(/마감됨 ·/).first()).toBeVisible();

  await page.goto('/admin/leave?tab=promotion');
  await expect(page.getByRole('tab', { name: '연차 촉진' })).toBeVisible();
  await expect(page.getByRole('link', { name: /증빙 기록 CSV/ })).toBeVisible();
});

async function prevMonth(page: import('@playwright/test').Page): Promise<string> {
  return page.evaluate(() => {
    const now = new Date(Date.now() + 9 * 3600_000);
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    return d.toISOString().slice(0, 7);
  });
}
