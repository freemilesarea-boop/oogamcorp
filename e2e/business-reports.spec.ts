import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

test('경영 리포트: 대표가 열고 기간을 바꾸고 엑셀을 내려받는다', async ({ page }) => {
  await loginAs(page);
  await page.goto('/admin/finance/business-report');
  await expect(page.getByRole('heading', { name: '경영 리포트' })).toBeVisible();
  await expect(page.getByText('월별 손익', { exact: true })).toBeVisible();
  await expect(page.getByText('예산 대비 실적', { exact: true })).toBeVisible();
  await expect(page.getByText('거래처별 실적', { exact: true })).toBeVisible();
  // 대표는 급여 관리 권한이 있어 인건비 구역이 보인다
  await expect(page.getByTestId('report-payroll')).toBeVisible();

  // 기간 전환: 올해 → 기간 표시가 'YYYY년'
  const year = new Date(Date.now() + 9 * 3600_000).getUTCFullYear();
  await page.getByRole('button', { name: '올해' }).click();
  await expect(page.getByTestId('report-period-label')).toHaveText(`${year}년`);
  await expect(page.getByTestId('report-range')).toHaveText(`${year}-01-01 ~ ${year}-12-31`);

  // 사용자 지정 기간 + 전년 동기 비교
  await page.getByRole('button', { name: '사용자 지정' }).click();
  await page.getByLabel('시작일').fill(`${year}-01-01`);
  await page.getByLabel('종료일').fill(`${year}-03-31`);
  await page.getByLabel('비교 기간').selectOption('last_year');
  await expect(page.getByTestId('report-period-label')).toHaveText(`${year}년 1분기`);
  await expect(page.getByText(`비교: ${year - 1}년 1분기`)).toBeVisible();

  // 엑셀 다운로드
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('report-export').click()]);
  expect(download.suggestedFilename()).toBe(`business-report-${year}-01-01_${year}-03-31.xlsx`);
});
