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

test('총 매출: 247streams 가 연동 토큰으로 결제를 보내면 총 매출에 들어간다', async ({ page, request }) => {
  await loginAs(page);
  const suffix = Date.now().toString(36);

  // 기본 출처가 247streams 인 연동 토큰
  await page.goto('/admin/settings/integrations');
  await page.getByRole('button', { name: '토큰 만들기' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('이름').fill(`247 매출 ${suffix}`);
  await dialog.getByLabel('기본 출처').fill('247streams');
  await dialog.getByRole('button', { name: '만들기' }).click();
  const token = await dialog.getByLabel('발급된 토큰').inputValue();
  await dialog.getByRole('button', { name: '닫기' }).first().click();

  const paidAt = new Date(Date.now() - 30 * 60_000).toISOString();
  const send = (entries: unknown[]) => request.post('/api/v1/integrations/revenue', { headers: { Authorization: `Bearer ${token}` }, data: { entries } });

  const res = await send([
    { externalId: `sub:${suffix}-1`, category: '월 구독', product: '스탠다드', amount: 19900, status: 'PAID', paidAt, payappMulNo: 'm1' },
    { externalId: `sub:${suffix}-2`, category: '월 구독', product: '스탠다드', amount: '19900', status: 'PAID', paidAt },
  ]);
  expect(res.status()).toBe(201);
  expect(await res.json()).toMatchObject({ source: '247streams', received: 2, saved: 2, skipped: 0 });

  // 같은 결제를 환불로 다시 보내면 덮어쓴다
  const refund = await send([{ externalId: `sub:${suffix}-2`, category: '월 구독', product: '스탠다드', amount: 19900, refundAmount: 19900, status: 'REFUNDED', paidAt, canceledAt: new Date().toISOString() }]);
  expect(refund.status()).toBe(201);

  // 잘못된 값은 400, 다른 서비스 토큰은 403, 토큰 없으면 401
  expect((await send([{ externalId: 'x', category: '월 구독', amount: -1, status: 'PAID', paidAt }])).status()).toBe(400);
  expect((await request.post('/api/v1/integrations/revenue', { data: { entries: [] } })).status()).toBe(401);

  await page.goto('/admin/finance/revenue');
  const card = page.getByTestId('revenue-source-STREAMS247');
  await expect(card).toContainText('₩19,900');
  await expect(card).toContainText('환불 ₩19,900');
  await expect(card).toContainText('받음');
});

test('총 매출: 기본 출처가 다른 연동 토큰으로는 매출을 넣을 수 없다', async ({ page, request }) => {
  await loginAs(page);
  await page.goto('/admin/settings/integrations');
  await page.getByRole('button', { name: '토큰 만들기' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('이름').fill(`E2UM 알림 ${Date.now().toString(36)}`);
  await dialog.getByLabel('기본 출처').fill('E2UM');
  await dialog.getByRole('button', { name: '만들기' }).click();
  const token = await dialog.getByLabel('발급된 토큰').inputValue();
  const res = await request.post('/api/v1/integrations/revenue', {
    headers: { Authorization: `Bearer ${token}` },
    data: { entries: [{ externalId: 'x', category: '월 구독', amount: 1000, status: 'PAID', paidAt: new Date().toISOString() }] },
  });
  expect(res.status()).toBe(403);
});
