import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 메신저 새 메시지 알림: 다른 화면에 있어도 소리·팝업, 탭 제목·앱 아이콘 숫자, 알림 설정 */

const PASSWORD = 'AlertPassw0rd!';

async function createEmployee(owner: Page, request: APIRequestContext, email: string, name: string) {
  const roles = await apiAs(owner, 'GET', '/settings/roles');
  const employeeRole = (roles.body as { id: string; key: string }[]).find((r) => r.key === 'EMPLOYEE')!;
  const inv = await apiAs(owner, 'POST', '/employees/invitations', { email, name, roleId: employeeRole.id });
  expect(inv.status).toBe(201);
  const token = new URL(inv.body.inviteUrl, 'http://x').searchParams.get('token')!;
  const res = await request.post('/api/v1/auth/accept-invitation', { data: { token, name, password: PASSWORD } });
  expect(res.ok()).toBeTruthy();
}

test('메신저 알림: 다른 화면에서도 새 메시지 팝업·소리, 탭 제목과 앱 아이콘에 안 읽은 수', async ({ page, browser, request }) => {
  const stamp = Date.now();
  const email = `alert-${stamp}@e2e.oogam`;
  await loginAs(page);
  await createEmployee(page, request, email, '알림직원');
  const ownerName = (await apiAs(page, 'GET', '/auth/me')).body.user.name as string;

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const emp = await ctx.newPage();
  // 소리(오실레이터 재생)와 앱 아이콘 숫자 호출을 기록
  await emp.addInitScript(() => {
    const w = window as unknown as { __chimes: number; __badges: (number | null)[] };
    w.__chimes = 0;
    w.__badges = [];
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...a: Parameters<typeof start>) {
      w.__chimes++;
      return start.apply(this, a);
    };
    Object.defineProperty(navigator, 'setAppBadge', { configurable: true, value: async (n?: number) => void w.__badges.push(n ?? -1) });
    Object.defineProperty(navigator, 'clearAppBadge', { configurable: true, value: async () => void w.__badges.push(null) });
  });
  await loginAs(emp, email, PASSWORD);
  const empId = (await apiAs(emp, 'GET', '/auth/me')).body.user.id as string;
  await emp.goto('/admin/my-tasks');
  await emp.mouse.click(5, 400); // 브라우저 소리 허용용 첫 클릭
  await emp.waitForTimeout(1500); // 대화 목록 첫 조회 (첫 목록은 알리지 않음)

  // 대표가 1:1 메시지
  const dm = (await apiAs(page, 'POST', '/messenger/dm', { userId: empId })).body.id as string;
  expect((await apiAs(page, 'POST', `/messenger/rooms/${dm}/messages`, { body: `내일 10시 회의 ${stamp}` })).status).toBe(201);

  const toast = emp.locator('[data-sonner-toast]').filter({ hasText: `내일 10시 회의 ${stamp}` });
  await expect(toast).toBeVisible({ timeout: 25_000 });
  await expect(toast).toContainText(ownerName);
  expect(await emp.evaluate(() => (window as unknown as { __chimes: number }).__chimes)).toBeGreaterThan(0);
  await expect(emp).toHaveTitle(/^\(1\) /);
  await expect(emp.getByLabel('안 읽은 메시지 1건').first()).toBeVisible({ timeout: 5_000 });
  await expect.poll(() => emp.evaluate(() => (window as unknown as { __badges: (number | null)[] }).__badges.at(-1))).toBe(1);
  await emp.screenshot({ path: 'test-results/messenger-alert-toast.png' });

  // 팝업의 '열기' → 그 대화로 이동, 읽으면 숫자가 사라진다
  await toast.getByRole('button', { name: '열기' }).click();
  await expect(emp).toHaveURL(new RegExp(`room=${dm}`));
  await expect(emp.getByRole('log', { name: '메시지 목록' })).toContainText(`내일 10시 회의 ${stamp}`);
  await expect(emp).not.toHaveTitle(/^\(\d+\) /, { timeout: 20_000 });
  await expect.poll(() => emp.evaluate(() => (window as unknown as { __badges: (number | null)[] }).__badges.at(-1))).toBe(null);

  // 지금 보고 있는 대화에 온 메시지는 팝업을 띄우지 않는다
  expect((await apiAs(page, 'POST', `/messenger/rooms/${dm}/messages`, { body: `보고 있는 방 ${stamp}` })).status).toBe(201);
  await expect(emp.getByRole('log', { name: '메시지 목록' })).toContainText(`보고 있는 방 ${stamp}`, { timeout: 20_000 });
  await emp.waitForTimeout(1500);
  await expect(emp.locator('[data-sonner-toast]').filter({ hasText: `보고 있는 방 ${stamp}` })).toHaveCount(0);

  // 알림 설정: 소리 끄기 → 팝업은 뜨고 소리는 안 난다
  await emp.getByRole('button', { name: '메신저 알림 설정' }).click();
  await emp.screenshot({ path: 'test-results/messenger-alert-settings.png' });
  await emp.getByRole('menuitem', { name: /알림 소리/ }).click();
  await expect(emp.getByRole('menuitem', { name: /알림 소리/ })).toContainText('꺼짐');
  await emp.keyboard.press('Escape');
  await emp.goto('/admin/my-tasks');
  await emp.waitForTimeout(1500);
  const before = await emp.evaluate(() => (window as unknown as { __chimes: number }).__chimes);
  expect((await apiAs(page, 'POST', `/messenger/rooms/${dm}/messages`, { body: `소리 없이 ${stamp}` })).status).toBe(201);
  await expect(emp.locator('[data-sonner-toast]').filter({ hasText: `소리 없이 ${stamp}` })).toBeVisible({ timeout: 25_000 });
  expect(await emp.evaluate(() => (window as unknown as { __chimes: number }).__chimes)).toBe(before);
  await ctx.close();
});
