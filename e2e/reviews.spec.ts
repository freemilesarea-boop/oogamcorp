import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

const PASSWORD = 'ReviewPassw0rd!';

async function createEmployee(owner: Page, request: APIRequestContext, email: string, name: string) {
  const roles = await apiAs(owner, 'GET', '/settings/roles');
  const employeeRole = (roles.body as { id: string; key: string }[]).find((r) => r.key === 'EMPLOYEE')!;
  const inv = await apiAs(owner, 'POST', '/employees/invitations', { email, name, roleId: employeeRole.id });
  expect(inv.status).toBe(201);
  const token = new URL(inv.body.inviteUrl, 'http://x').searchParams.get('token')!;
  const res = await request.post('/api/v1/auth/accept-invitation', { data: { token, name, password: PASSWORD } });
  expect(res.ok()).toBeTruthy();
}

/** 기본 평가 양식의 필수 항목 채우기 */
async function fillDefaultForm(page: Page, rating: number) {
  await page.getByRole('radiogroup', { name: '목표 달성도' }).getByRole('radio', { name: new RegExp(`^${rating}점`) }).click();
  await page.getByRole('textbox', { name: '주요 성과와 기여 *' }).fill('신규 기능을 일정 안에 출시했습니다.');
  for (const c of ['협업', '문제 해결', '책임감', '커뮤니케이션']) {
    await page.getByRole('radiogroup', { name: `핵심 역량 - ${c}` }).getByRole('radio', { name: new RegExp(`^${rating}점`) }).click();
  }
}

test('인사평가: 주기 만들기 → 자기 평가 → 매니저 평가 → 결과 공개 → 피평가자가 결과 확인', async ({ page, browser, request }) => {
  const stamp = Date.now();
  const email = `review-${stamp}@e2e.oogam`;
  const name = `평가직원${String(stamp).slice(-4)}`;
  await loginAs(page);
  await createEmployee(page, request, email, name);
  page.on('dialog', (d) => void d.accept());

  // 1) 대표: 주기 만들기 마법사 (동료 평가·보정 끔)
  await page.goto('/admin/reviews');
  await page.getByRole('link', { name: '평가 주기 관리' }).first().click();
  await page.getByRole('link', { name: '주기 만들기' }).click();
  await expect(page).toHaveURL(/\/admin\/reviews\/cycles\/new$/);
  const cycleName = `E2E 평가 ${stamp}`;
  await page.getByLabel('주기 이름').fill(cycleName);
  await page.getByLabel('평가 기간 시작').fill('2026-07-01');
  await page.getByLabel('평가 기간 종료').fill('2026-12-31');
  await page.getByRole('button', { name: '다음' }).click();
  await page.getByRole('switch', { name: '동료 평가' }).click();
  await page.getByRole('switch', { name: '보정(캘리브레이션)' }).click();
  await page.getByRole('button', { name: '다음' }).click();
  await page.getByRole('button', { name: '다음' }).click();
  await page.getByRole('button', { name: '주기 만들기' }).click();
  await expect(page).toHaveURL(/\/admin\/reviews\/cycles\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: cycleName })).toBeVisible();
  const cycleId = page.url().split('/').pop()!;

  // 직원의 매니저를 대표로 지정 (부서장이 없는 테스트 데이터)
  const me = await apiAs(page, 'GET', '/auth/me');
  const detail = await apiAs(page, 'GET', `/reviews/cycles/${cycleId}`);
  const row = (detail.body.participants as { id: string; reviewee: { name: string } }[]).find((r) => r.reviewee.name === name)!;
  expect(row).toBeTruthy();
  expect((await apiAs(page, 'PATCH', `/reviews/participants/${row.id}/reviewer`, { reviewerId: me.body.user.id })).status).toBe(200);

  await page.reload();
  await page.getByRole('button', { name: '평가 시작' }).click();
  await expect(page.getByText(/'자기 평가' 단계로 넘어갔습니다/)).toBeVisible();

  // 2) 직원: 자기 평가 작성·제출
  const ctx = await browser.newContext();
  const staff = await ctx.newPage();
  staff.on('dialog', (d) => void d.accept());
  await loginAs(staff, email, PASSWORD);
  await staff.goto('/admin/reviews?tab=write');
  await staff.getByRole('link', { name: /나의 자기 평가/ }).click();
  await expect(staff.getByRole('heading', { name: `내 평가 — ${cycleName}` })).toBeVisible();
  await fillDefaultForm(staff, 4);
  await expect(staff.getByText(/임시 저장됨/)).toBeVisible({ timeout: 10_000 });
  await staff.getByRole('button', { name: '제출', exact: true }).click();
  await expect(staff.getByText('자기 평가를 제출했습니다.')).toBeVisible();

  // 3) 대표: 매니저 평가 단계로 → 매니저 평가 작성
  await page.reload();
  await page.getByRole('button', { name: '매니저 평가(으)로' }).click();
  await expect(page.getByText(/'매니저 평가' 단계로 넘어갔습니다/)).toBeVisible();
  await page.goto(`/admin/reviews/participants/${row.id}`);
  await expect(page.getByText('신규 기능을 일정 안에 출시했습니다.')).toBeVisible(); // 제출된 자기 평가
  await fillDefaultForm(page, 3);
  await page.getByRole('radiogroup', { name: '종합 등급' }).getByRole('radio', { name: /^3점/ }).click();
  await page.getByRole('button', { name: '제출', exact: true }).click();
  await expect(page.getByText('매니저 평가를 제출했습니다.')).toBeVisible();

  // 4) 결과 공개 (보정 단계 없음)
  await page.goto(`/admin/reviews/cycles/${cycleId}`);
  await page.getByRole('button', { name: '결과 공개(으)로' }).click();
  await expect(page.getByText(/'결과 공개' 단계로 넘어갔습니다/)).toBeVisible();

  // 5) 직원: 결과 확인
  await staff.goto('/admin/reviews');
  await staff.getByRole('link', { name: new RegExp(cycleName) }).click();
  await expect(staff.getByRole('heading', { name: '평가 결과' })).toBeVisible();
  await expect(staff.getByTestId('final-rating')).toContainText('3');
  await staff.getByLabel('결과 확인 (의견은 선택)').fill('피드백 감사합니다');
  await staff.getByRole('button', { name: '확인했습니다' }).click();
  await expect(staff.getByText('평가 결과를 확인했습니다.')).toBeVisible();
  await expect(staff.getByText(/에 확인했습니다/)).toBeVisible();
  await ctx.close();
});
