import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

test('PWA: 매니페스트·서비스 워커 제공, 관리자 화면에 연결', async ({ page, request }) => {
  const m = await request.get('/manifest.webmanifest');
  expect(m.status()).toBe(200);
  const manifest = await m.json();
  expect(manifest).toMatchObject({ start_url: '/admin', display: 'standalone' });
  expect(manifest.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true);
  const sw = await request.get('/sw.js');
  expect(sw.status()).toBe(200);
  expect(sw.headers()['cache-control']).toContain('no-cache');
  expect(await sw.text()).toContain("addEventListener('push'");
  expect((await request.get('/pwa/icon-192.png')).status()).toBe(200);

  await loginAs(page);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  // VAPID 미설정 배포에서는 푸시가 꺼져 있고, 설정 카드도 보이지 않는다
  const key = await apiAs(page, 'GET', '/notifications/push/key');
  expect(key.body).toMatchObject({ enabled: false, publicKey: null });
  await page.goto('/admin/notifications');
  await expect(page.getByRole('heading', { name: '알림' })).toBeVisible();
  await expect(page.getByLabel('기기 알림 설정')).toHaveCount(0);
});

test('캘린더: 매주 반복 일정을 만들면 매주 표시된다', async ({ page }) => {
  await loginAs(page);
  await page.goto('/admin/calendar');
  await page.getByRole('button', { name: '새 일정' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('제목').fill('E2E 주간 회의');
  await dialog.getByLabel('반복').selectOption('WEEKLY');
  await dialog.getByRole('button', { name: '만들기' }).click();
  await expect(dialog).toBeHidden();

  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const to = new Date(now.getFullYear(), now.getMonth() + 2, 1).toISOString();
  const r = await apiAs(page, 'GET', `/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
  const occ = (r.body.events as { title: string; recurring: boolean }[]).filter((e) => e.title === 'E2E 주간 회의');
  expect(occ.length).toBeGreaterThanOrEqual(4);
  expect(occ.every((e) => e.recurring)).toBe(true);
  // 다음 달로 넘겨도 반복 일정이 보인다
  await page.getByRole('button', { name: '다음' }).click();
  await expect.poll(() => page.getByText('E2E 주간 회의').count(), { timeout: 10_000 }).toBeGreaterThanOrEqual(4);
});

test('데이터베이스: 수식 속성 계산과 타임라인 보기', async ({ page }) => {
  await loginAs(page);
  const db = (await apiAs(page, 'POST', '/databases', { name: 'E2E 일정표' })).body;
  const props = (await apiAs(page, 'GET', `/databases/${db.id}`)).body.properties as { id: string; type: string }[];
  const title = props.find((p) => p.type === 'TITLE')!.id;
  const budget = (await apiAs(page, 'POST', `/databases/${db.id}/properties`, { name: '예산', type: 'NUMBER' })).body.id;
  const period = (await apiAs(page, 'POST', `/databases/${db.id}/properties`, { name: '기간', type: 'DATE' })).body.id;
  const f = await apiAs(page, 'POST', `/databases/${db.id}/properties`, { name: '부가세 포함', type: 'FORMULA', config: { expression: 'round(prop("예산") * 1.1)' } });
  expect(f.status).toBe(201);
  const today = new Date();
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const end = new Date(today.getTime() + 5 * 86400000);
  expect((await apiAs(page, 'POST', `/databases/${db.id}/rows`, { cells: { [title]: '런칭 준비', [budget]: 1000, [period]: { start: ymd(today), end: ymd(end) } } })).status).toBe(201);

  await page.goto(`/admin/databases/${db.id}`);
  await expect(page.getByText('1,100').or(page.getByText('1100')).first()).toBeVisible();

  const view = await apiAs(page, 'POST', `/databases/${db.id}/views`, { name: '타임라인', type: 'TIMELINE' });
  expect(view.status).toBe(201);
  await page.goto(`/admin/databases/${db.id}?view=${view.body.id}`);
  await expect(page.getByText('런칭 준비').first()).toBeVisible();
  await expect(page.getByText('타임라인에 사용할 날짜 속성이 없습니다')).toHaveCount(0);
});
