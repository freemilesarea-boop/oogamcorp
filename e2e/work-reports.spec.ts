import { expect, test, type Page } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 업무 보고: 지난주 보고 → 이번 주 보고(같은 업무 자동 비교) → 링크·사진 첨부 → 제출 → 전체 보기 */
const kstPlus = (n: number) => new Date(Date.now() + 9 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

async function png(page: Page) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 400; c.height = 300;
    const g = c.getContext('2d')!;
    g.fillStyle = '#36c'; g.fillRect(0, 0, 400, 300);
    return c.toDataURL('image/png').split(',')[1];
  });
  return { name: 'result.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') };
}

test('주간 업무 보고: 지난주 대비 변화율·링크·사진·제출', async ({ page }) => {
  await loginAs(page);
  // 지난주 보고 (API 로 준비)
  const last = await apiAs(page, 'POST', '/work-reports', { period: 'WEEKLY', date: kstPlus(-7) });
  expect(last.status).toBe(201);
  const put = await apiAs(page, 'PUT', `/work-reports/${last.body.id}`, {
    summary: '지난주',
    items: [
      { title: '인스타 광고 집행', metricName: '전환수', unit: '건', value: 80 },
      { title: 'CS 응대', metricName: '평균 응답시간', unit: '분', value: 30, direction: 'LOWER' },
    ],
  });
  expect(put.status).toBe(200);

  await page.goto('/admin/work-reports');
  await expect(page.getByRole('heading', { name: '업무 보고', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '이번 주 보고 쓰기' }).click();
  await expect(page).toHaveURL(/\/admin\/work-reports\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: '주간 업무 보고' })).toBeVisible();

  // 지난주 업무가 '지난 값'과 함께 불러와진다
  await expect(page.getByLabel('1번 업무명')).toHaveValue('인스타 광고 집행');
  await expect(page.getByLabel('1번 지난 값')).toHaveValue('80');
  await expect(page.getByLabel('2번 판단 기준')).toHaveValue('LOWER');

  await page.getByLabel('이번 기간 요약').fill('인스타 캠페인 마무리, CS 응답 개선');
  await page.getByLabel('1번 이번 값').fill('100');
  const items = page.getByTestId('work-item-editor');
  await expect(items.nth(0).locator('[data-outcome="improved"]')).toContainText('+25% 좋아짐');
  await page.getByLabel('2번 이번 값').fill('36');
  await expect(items.nth(1).locator('[data-outcome="worse"]')).toContainText('+20% 나빠짐');

  // 숫자 지표 없는 업무: 변화율 직접 입력
  await page.getByRole('button', { name: '업무 추가' }).last().click();
  await page.getByLabel('3번 업무명').fill('블로그 운영');
  await page.getByLabel('3번 변화율 직접 입력').fill('-5');
  await expect(items.nth(2)).toContainText('-5% 나빠짐');

  // 링크
  await page.getByRole('button', { name: '링크 추가' }).click();
  await page.getByLabel('링크 1 이름').fill('광고 대시보드');
  await page.getByLabel('링크 1 주소').fill('https://ads.example.com/board');

  await page.getByRole('button', { name: '저장', exact: true }).first().click();
  await expect(page.getByText('저장했습니다.').last()).toBeVisible();

  // 사진
  await page.getByLabel('사진·파일 선택').setInputFiles(await png(page));
  await expect(page.getByRole('img', { name: 'result.png' })).toBeVisible();

  await page.getByRole('button', { name: '제출', exact: true }).click();
  await expect(page.getByText('보고를 제출했습니다.').last()).toBeVisible();
  await expect(page.getByText('제출됨').first()).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/work-report-detail.png', fullPage: true });

  // 전체 보기 (대표)
  await page.goto('/admin/work-reports?scope=all');
  const row = page.getByRole('list', { name: '업무 보고 목록' }).getByRole('link').first();
  await expect(row).toContainText('제출됨');
  await expect(row).toContainText('▲ 좋아짐 1');
  await expect(row).toContainText('▼ 나빠짐 2');
  await page.screenshot({ path: 'test-results/work-report-list.png', fullPage: true });

  // 다시 들어가 읽기: 링크 유지
  await row.click();
  await expect(page.getByLabel('링크 1 주소')).toHaveValue('https://ads.example.com/board');
});
