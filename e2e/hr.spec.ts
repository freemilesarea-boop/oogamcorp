import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

/** 9단계 인사 고도화: 급여명세서 작성·발행 → 내 급여명세서 열람(인쇄 화면) → 재직증명서 발급·인쇄 화면 */
test('급여명세서 작성·발행 후 내 급여명세서에서 확인, 재직증명서 발급', async ({ page, context }) => {
  await loginAs(page);
  // 시드 대표의 입사일이 오늘이므로 이번 달(한국 기준)을 귀속 월로 쓴다
  const month = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 7);

  await page.goto('/admin/hr/payroll');
  await expect(page.getByRole('heading', { name: '급여명세서' })).toBeVisible();
  await page.getByRole('button', { name: '새 급여명세서' }).first().click();
  const create = page.getByRole('dialog');
  await create.getByLabel('귀속 월').fill(month);
  await create.getByRole('button', { name: '만들기' }).click();
  await expect(page).toHaveURL(/\/admin\/hr\/payroll\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: `${month} 급여명세서` })).toBeVisible();

  // 명세서 편집: 기본급 입력 → 4대보험 제안값 → 저장
  // 다른 테스트가 만든 직원이 있을 수 있으므로 로그인한 대표(시드 이름 '최고관리자')의 행을 고른다
  await page.getByRole('row').filter({ hasText: '최고관리자' }).filter({ hasText: '편집' }).first().getByRole('button', { name: '편집' }).click();
  const editor = page.getByRole('dialog');
  await editor.getByRole('button', { name: '항목 추가' }).first().click();
  await editor.getByLabel('지급 항목 이름').fill('기본급');
  await editor.getByLabel('기본급 금액').fill('3000000');
  await editor.getByRole('button', { name: '4대보험 제안값 채우기' }).click();
  await expect(editor.getByLabel('국민연금 금액')).toHaveValue('135000');
  await expect(editor.getByLabel('장기요양보험 금액')).toHaveValue('13770');
  await expect(editor.getByText('2,717,880원')).toBeVisible();
  await editor.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('저장했습니다.')).toBeVisible();
  await expect(page.getByRole('cell', { name: '2,717,880원' })).toBeVisible();

  // 발행
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: '발행', exact: true }).click();
  await expect(page.getByText('발행했습니다. 직원에게 알림을 보냈습니다.')).toBeVisible();
  await expect(page.getByRole('button', { name: '발행 취소' })).toBeVisible();

  // 내 급여명세서
  await page.goto('/admin/me/payslips');
  await page.getByRole('link', { name: `${month} 급여명세서` }).click();
  await expect(page).toHaveURL(/\/admin\/me\/payslips\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: '급여명세서' })).toBeVisible();
  await expect(page.getByText('2,717,880원')).toBeVisible();
  await expect(page.getByRole('cell', { name: '국민연금' })).toBeVisible();
  await expect(page.getByRole('button', { name: /인쇄/ })).toBeVisible();
  // 인쇄 화면에는 워크스페이스 메뉴가 없다
  await expect(page.getByRole('navigation')).toHaveCount(0);

  // 재직증명서 발급 → 새 창 인쇄 화면
  await page.goto('/admin/me/certificates');
  await page.getByRole('button', { name: '재직증명서 발급' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('용도').fill('은행 제출용');
  const popup = context.waitForEvent('page');
  await dialog.getByRole('button', { name: '발급' }).click();
  const cert = await popup;
  await cert.waitForLoadState();
  await expect(cert.getByRole('heading', { name: '재직증명서' })).toBeVisible();
  await expect(cert.getByText(/OG-\d{4}-0001/).first()).toBeVisible();
  await expect(cert.getByText('(직인 생략)')).toBeVisible();
  await expect(cert.getByRole('cell', { name: '은행 제출용' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '은행 제출용' })).toBeVisible();
});

test('입사 체크리스트: 기본 양식으로 시작 → 내 할 일에서 완료', async ({ page }) => {
  await loginAs(page);
  await page.goto('/admin/hr/checklists');
  await page.getByRole('tab', { name: '양식' }).click();
  await expect(page.getByText('기본 입사 체크리스트')).toBeVisible();
  await expect(page.getByText('기본 퇴사 체크리스트')).toBeVisible();

  await page.getByRole('button', { name: '체크리스트 시작' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '직원 선택' }).click();
  await page.getByRole('listbox').getByRole('option').first().click();
  await dialog.getByRole('button', { name: '시작' }).click();
  await expect(page.getByText(/입사 체크리스트를 시작했습니다/)).toBeVisible();
  await page.getByRole('tab', { name: '진행 중' }).click();
  await expect(page.getByRole('progressbar')).toHaveCount(1);

  await page.goto('/admin/me/checklists');
  const item = page.getByRole('checkbox', { name: '근로계약서 작성 완료' });
  await expect(item).toBeVisible();
  await item.click();
  await expect(page.getByText('완료했습니다.')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: '근로계약서 작성 완료' })).toHaveCount(0);
});
