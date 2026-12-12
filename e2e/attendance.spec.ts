import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

test('근태: 홈에서 출근 → 출퇴근 화면에 기록, 휴가 신청은 대표라 바로 확정', async ({ page }) => {
  await loginAs(page);
  // 홈 대시보드의 출퇴근 위젯: 출근하면 버튼이 '퇴근하기' 로 바뀐다
  const widget = page.getByTestId('clock-widget');
  await expect(widget).toBeVisible();
  const today = await apiAs(page, 'GET', '/attendance/today');
  if (!today.body.record?.clockInAt) {
    await widget.getByRole('button', { name: '출근하기' }).click();
    await expect(page.getByText(/출근했습니다/)).toBeVisible();
  }
  await expect(widget.getByRole('button', { name: '출근하기' })).toHaveCount(0);
  await expect(widget.getByTestId('clock-status')).toHaveText(/근무 중|퇴근/);

  await page.goto('/admin/attendance');
  await expect(page.getByRole('heading', { name: '출퇴근' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '월별 기록' })).toBeVisible();
  await expect(page.getByRole('tab', { name: '근무 정책' })).toBeVisible();

  // 대표 연차를 넣고 휴가 신청
  const me = await apiAs(page, 'GET', '/auth/me');
  const year = new Date().getFullYear() + 1;
  await apiAs(page, 'POST', '/attendance/leave/set-balance', { userId: me.body.user.id, year, remaining: 5, note: 'E2E 연차' });
  await page.goto('/admin/leave');
  await page.getByRole('combobox', { name: '연도' }).first().selectOption(String(year));
  await expect(page.getByText('5일').first()).toBeVisible();
  await page.getByRole('button', { name: '휴가 신청' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('시작일').fill(`${year}-03-02`);
  await dialog.getByLabel('종료일').fill(`${year}-03-03`);
  await dialog.getByRole('button', { name: '신청' }).click();
  await expect(page.getByText(/휴가가 확정됐습니다/)).toBeVisible();
  const bal = await apiAs(page, 'GET', `/attendance/leave/balance?year=${year}`);
  expect(bal.body.remaining).toBeLessThan(5);
});
