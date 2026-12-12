import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 한국 날짜 기준 n일 뒤 (YYYY-MM-DD) */
const kstPlus = (n: number) => new Date(Date.now() + 9 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

test('목표: 대표가 주기·회사 목표·KR 을 만들고, 직원이 정렬된 개인 목표를 세워 체크인하면 진행률이 보인다', async ({ page, browser }) => {
  await loginAs(page);
  const suffix = Date.now().toString(36);
  const cycleName = `E2E 분기 ${suffix}`;
  const companyTitle = `고객 만족 최고 달성 ${suffix}`;
  const personalTitle = `응답 속도 개선 ${suffix}`;

  // ── 대표: 주기 만들기 ──
  await page.goto('/admin/goals');
  await expect(page.getByRole('heading', { name: '목표', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '새 주기' }).first().click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('이름').fill(cycleName);
  await dialog.getByLabel('시작일').fill(kstPlus(-30));
  await dialog.getByLabel('종료일').fill(kstPlus(60));
  await dialog.getByLabel('상태').selectOption('ACTIVE');
  await dialog.getByRole('button', { name: '만들기' }).click();
  await expect(page.getByText('주기를 만들었습니다.')).toBeVisible();
  const cycles = await apiAs(page, 'GET', '/goals/cycles');
  const cycle = (cycles.body as { id: string; name: string }[]).find((c) => c.name === cycleName)!;
  await page.goto(`/admin/goals?cycle=${cycle.id}`);
  await expect(page.getByLabel('주기', { exact: true })).toHaveValue(cycle.id);

  // ── 대표: 회사 목표 + KR ──
  await page.getByRole('button', { name: '목표 추가' }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('수준')).toHaveValue('COMPANY');
  await dialog.getByLabel('목표', { exact: true }).fill(companyTitle);
  await dialog.getByRole('button', { name: '만들기' }).click();
  await expect(page.getByText('목표를 만들었습니다.')).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/goals\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: companyTitle })).toBeVisible();
  await page.getByRole('button', { name: '핵심 결과 추가' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('핵심 결과', { exact: true }).fill('고객 만족도 점수');
  await dialog.getByLabel('시작 값').fill('70');
  await dialog.getByLabel('목표 값').fill('90');
  await dialog.getByLabel('단위').fill('점');
  await dialog.getByRole('button', { name: '추가' }).click();
  await expect(page.getByText('핵심 결과를 추가했습니다.')).toBeVisible();
  await expect(page.getByTestId('key-result').getByText('고객 만족도 점수')).toBeVisible();

  // ── 직원 초대 ──
  const roles = await apiAs(page, 'GET', '/settings/roles');
  const employeeRole = (roles.body as { id: string; key: string }[]).find((r) => r.key === 'EMPLOYEE')!;
  const email = `goals-${suffix}@e2e.oogam`;
  const inv = await apiAs(page, 'POST', '/employees/invitations', { email, name: '목표직원', roleId: employeeRole.id });
  expect(inv.status).toBe(201);
  const token = new URL(inv.body.inviteUrl, 'http://x').searchParams.get('token')!;
  const ctx = await browser.newContext();
  const staff = await ctx.newPage();
  await staff.goto(`/admin/accept-invite?token=${token}`);
  await staff.getByLabel('비밀번호', { exact: true }).fill('StaffPassw0rd!');
  await staff.getByLabel('비밀번호 확인').fill('StaffPassw0rd!');
  await staff.getByRole('button', { name: '계정 활성화' }).click();
  await expect(staff).toHaveURL(/\/admin\/login/);
  await loginAs(staff, email, 'StaffPassw0rd!');

  // ── 직원: 회사 목표에 정렬된 개인 목표 ──
  await staff.goto(`/admin/goals?cycle=${cycle.id}`);
  await expect(staff.getByRole('link', { name: new RegExp(companyTitle) })).toBeVisible();
  // 직원은 주기를 관리할 수 없다
  await expect(staff.getByRole('button', { name: '새 주기' })).toHaveCount(0);
  await staff.getByRole('button', { name: '목표 추가' }).click();
  dialog = staff.getByRole('dialog');
  await expect(dialog.getByLabel('수준')).toHaveValue('PERSONAL');
  await expect(dialog.getByLabel('수준').locator('option')).toHaveCount(1);
  await dialog.getByLabel('목표', { exact: true }).fill(personalTitle);
  await dialog.getByLabel('상위 목표 (정렬)').selectOption({ label: `[회사] ${companyTitle}` });
  await dialog.getByRole('button', { name: '만들기' }).click();
  await expect(staff.getByText('목표를 만들었습니다.')).toBeVisible();
  await expect(staff.getByRole('heading', { name: personalTitle })).toBeVisible();
  await expect(staff.getByRole('link', { name: companyTitle })).toBeVisible();

  await staff.getByRole('button', { name: '핵심 결과 추가' }).click();
  dialog = staff.getByRole('dialog');
  await dialog.getByLabel('핵심 결과', { exact: true }).fill('문의 처리 건수');
  await dialog.getByLabel('시작 값').fill('0');
  await dialog.getByLabel('목표 값').fill('10');
  await dialog.getByLabel('단위').fill('건');
  await dialog.getByRole('button', { name: '추가' }).click();
  await expect(staff.getByText('핵심 결과를 추가했습니다.')).toBeVisible();
  await expect(staff.getByTestId('objective-progress')).toHaveText('0%');

  // ── 직원: 체크인 ──
  await staff.getByRole('button', { name: '체크인', exact: true }).click();
  await staff.getByLabel(/현재 값/).fill('5');
  await staff.getByLabel('코멘트 (선택)').fill('첫 주 진척');
  await staff.getByRole('button', { name: '체크인 기록' }).click();
  await expect(staff.getByText('체크인을 기록했습니다.')).toBeVisible();
  await expect(staff.getByTestId('objective-progress')).toHaveText('50%');
  await expect(staff.getByText('체크인 기록 1건')).toBeVisible();

  // 대시보드 '내 목표' 카드
  await staff.goto('/admin');
  await expect(staff.getByRole('heading', { name: '내 목표' })).toBeVisible();
  await expect(staff.getByRole('link', { name: new RegExp(personalTitle) })).toBeVisible();
  await ctx.close();

  // ── 대표: 정렬 트리에서 직원 목표와 진행률 확인 ──
  await page.goto(`/admin/goals?cycle=${cycle.id}&tab=tree`);
  const tree = page.getByRole('tree', { name: '목표 정렬 트리' });
  await expect(tree.getByText(companyTitle)).toBeVisible();
  const child = tree.getByRole('link', { name: new RegExp(personalTitle) });
  await expect(child).toBeVisible();
  await expect(child.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');
  await expect(tree.getByText('하위 50%')).toBeVisible();
});
