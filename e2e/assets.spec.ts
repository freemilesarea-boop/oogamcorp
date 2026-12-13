import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 11단계 비품·자산: 분류·자산 등록 → 직원에게 지급 → 직원이 내 자산에서 확인 → 반납 */
test('자산 분류·자산 등록, 직원 지급 후 내 자산에서 확인, 반납', async ({ page, browser }) => {
  const suffix = String(Date.now() % 100000);
  const code = `E${suffix}`.slice(0, 6);
  const category = `E2E 노트북 ${suffix}`;
  const assetName = `E2E 맥북 ${suffix}`;
  const staffEmail = `assets-staff-${suffix}@e2e.oogam`;
  const staffName = `자산직원${suffix}`;

  await loginAs(page);
  // 지급받을 직원 계정 (초대 → 수락)
  const roles = await apiAs(page, 'GET', '/settings/roles');
  const employeeRole = (roles.body as { id: string; key: string }[]).find((r) => r.key === 'EMPLOYEE')!;
  const inv = await apiAs(page, 'POST', '/employees/invitations', { email: staffEmail, name: staffName, roleId: employeeRole.id });
  expect(inv.status).toBe(201);
  const token = new URL(inv.body.inviteUrl, 'http://x').searchParams.get('token')!;
  const ctx = await browser.newContext();
  const staff = await ctx.newPage();
  await staff.goto(`/admin/accept-invite?token=${token}`);
  await staff.getByLabel('비밀번호', { exact: true }).fill('StaffPassw0rd!');
  await staff.getByLabel('비밀번호 확인').fill('StaffPassw0rd!');
  await staff.getByRole('button', { name: '계정 활성화' }).click();
  await expect(staff).toHaveURL(/\/admin\/login/);
  await loginAs(staff, staffEmail, 'StaffPassw0rd!');

  // 분류 만들기
  await page.goto('/admin/assets/categories');
  await expect(page.getByRole('heading', { name: '자산 분류' })).toBeVisible();
  await page.getByRole('button', { name: '분류 추가' }).click();
  const catDialog = page.getByRole('dialog');
  await catDialog.getByLabel('분류 이름').fill(category);
  await catDialog.getByLabel('자산 번호 접두어').fill(code);
  await catDialog.getByLabel('기본 내용연수 (개월)').fill('48');
  await catDialog.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('분류를 저장했습니다.')).toBeVisible();
  await expect(page.getByRole('cell', { name: `OG-${code}-` })).toBeVisible();

  // 자산 등록 → 상세로 이동, 자동 번호
  await page.goto('/admin/assets');
  await expect(page.getByRole('heading', { name: '자산', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '자산 등록' }).first().click();
  const form = page.getByRole('dialog');
  await form.getByLabel('분류').selectOption({ label: `${category} (${code})` });
  await form.getByLabel('자산 이름').fill(assetName);
  await form.getByLabel('시리얼 번호').fill(`SN-${suffix}`);
  await form.getByLabel('구입가 (원)').fill('2400000');
  await form.getByRole('button', { name: '등록' }).click();
  await expect(page).toHaveURL(/\/admin\/assets\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: assetName })).toBeVisible();
  await expect(page.getByText(`OG-${code}-0001`).first()).toBeVisible();
  await expect(page.getByText('₩2,400,000').first()).toBeVisible();

  // 지급
  await page.getByRole('button', { name: '지급', exact: true }).click();
  const assign = page.getByRole('dialog');
  await assign.getByRole('button', { name: '직원 선택' }).click();
  await page.getByPlaceholder('이름 또는 이메일 검색').fill(staffName);
  await page.getByRole('listbox').getByRole('option', { name: new RegExp(staffName) }).click();
  await assign.getByRole('button', { name: '확인' }).click();
  await expect(page.getByText('지급했습니다.')).toBeVisible();
  await expect(page.getByText('지급 중').first()).toBeVisible();
  await expect(page.getByText(`${staffName} 님에게 지급`)).toBeVisible();

  // 직원: 내 정보 > 내 자산
  await staff.goto('/admin/me/assets');
  await expect(staff.getByRole('heading', { name: '내 자산' })).toBeVisible();
  const card = staff.getByTestId('my-asset').filter({ hasText: assetName });
  await expect(card).toBeVisible();
  await expect(card.getByText(`OG-${code}-0001`)).toBeVisible();
  // 직원은 자산 관리 화면·구입가에 접근할 수 없다
  expect((await apiAs(staff, 'GET', '/assets')).status).toBe(403);

  // 반납
  await page.getByRole('button', { name: '반납', exact: true }).click();
  const ret = page.getByRole('dialog');
  await ret.getByLabel('반납 상태').selectOption('GOOD');
  await ret.getByRole('button', { name: '확인' }).click();
  await expect(page.getByText('반납 처리했습니다.')).toBeVisible();
  await expect(page.getByText(`${staffName} 님 반납 (양호)`)).toBeVisible();
  await expect(page.getByRole('button', { name: '지급', exact: true })).toBeVisible();

  await staff.reload();
  await expect(staff.getByRole('heading', { name: '반납한 자산' })).toBeVisible();
  await expect(staff.getByTestId('my-asset').filter({ hasText: assetName })).toHaveCount(0);
  await ctx.close();
});
