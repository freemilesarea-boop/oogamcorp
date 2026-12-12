import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 휴대폰 화면: 하단 탭 바·출퇴근 위젯·오프라인 안내 */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('모바일: 하단 탭 바로 이동하고 홈 위젯에서 출근', async ({ page }) => {
  await loginAs(page);
  const bar = page.getByTestId('mobile-tab-bar');
  await expect(bar).toBeVisible();
  for (const name of ['홈', '내 업무', '메신저', '알림', '더보기']) await expect(bar.getByText(name, { exact: true })).toBeVisible();
  await expect(bar.getByRole('link', { name: /홈/ })).toHaveAttribute('aria-current', 'page');

  // 본문 마지막 요소가 탭 바에 가려지지 않도록 하단 여백이 있다
  const pad = await page.locator('main#main').evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
  expect(pad).toBeGreaterThanOrEqual(56);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  // 출퇴근 위젯
  const widget = page.getByTestId('clock-widget');
  await expect(widget).toBeVisible();
  const today = await apiAs(page, 'GET', '/attendance/today');
  if (!today.body.record?.clockInAt && !today.body.openYesterday) {
    await expect(widget.getByTestId('clock-status')).toHaveText('출근 전');
    await widget.getByRole('button', { name: '출근하기' }).click();
    await expect(page.getByText(/출근했습니다/)).toBeVisible();
  }
  await expect(widget.getByTestId('clock-status')).toHaveText(/근무 중|퇴근/);

  // 알림 탭
  await bar.getByRole('link', { name: /알림/ }).click();
  await expect(page).toHaveURL(/\/admin\/notifications$/);
  await expect(bar.getByRole('link', { name: /알림/ })).toHaveAttribute('aria-current', 'page');

  // 더보기 → 드로어 메뉴
  await bar.getByRole('button', { name: '더보기 메뉴 열기' }).click();
  const drawer = page.getByRole('complementary', { name: '워크스페이스 메뉴' });
  await expect(drawer.getByRole('link', { name: '프로젝트' })).toBeVisible();
  await drawer.getByRole('link', { name: '프로젝트' }).click();
  await expect(page).toHaveURL(/\/admin\/projects$/);
});

test('데스크톱 폭에서는 하단 탭 바가 없다', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await loginAs(page);
  await expect(page.getByTestId('mobile-tab-bar')).toBeHidden();
});

test('오프라인: 안내 페이지 제공 + 연결 끊김 띠 + 서비스 워커 대체 응답', async ({ page, context }) => {
  const res = await page.goto('/offline.html');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: '오프라인 상태입니다' })).toBeVisible();
  await expect(page.getByRole('link', { name: '다시 시도' })).toBeVisible();

  await loginAs(page);
  // 알림 권한과 상관없이 서비스 워커가 /admin 범위로 등록·활성화된다
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(new URL(scope).pathname).toBe('/admin');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15_000 }).catch(() => undefined);
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();

  await context.setOffline(true);
  await expect(page.getByText('오프라인 — 연결되면 자동으로 다시 불러옵니다')).toBeVisible();

  // 화면 이동이 실패하면 미리 저장한 오프라인 페이지로 응답
  await page.goto('/admin/my-tasks').catch(() => undefined);
  await expect(page.getByRole('heading', { name: '오프라인 상태입니다' })).toBeVisible();

  await context.setOffline(false);
  await page.goto('/admin');
  await expect(page.getByTestId('mobile-tab-bar')).toBeVisible();
  await expect(page.getByText('오프라인 — 연결되면 자동으로 다시 불러옵니다')).toBeHidden();
});
