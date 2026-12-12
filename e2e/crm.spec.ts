import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

/** 한국 날짜 기준 n일 뒤 (YYYY-MM-DD) */
const kstPlus = (n: number) => new Date(Date.now() + 9 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

test('거래처 등록 → 연락처·응대 기록 → 계약 등록 → 계약 목록에서 만료 임박(D-n) 확인', async ({ page }) => {
  await loginAs(page);
  const suffix = Date.now().toString(36);
  const name = `오감카페 ${suffix}`;

  await page.goto('/admin/crm');
  await expect(page.getByRole('heading', { name: '거래처', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '거래처 등록' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('거래처 이름').fill(name);
  await dialog.getByLabel('사업자등록번호').fill('123-45');
  await expect(dialog.getByText('사업자등록번호는 숫자 10자리입니다.', { exact: false })).toBeVisible();
  await dialog.getByLabel('사업자등록번호').fill(`${Date.now()}`.slice(-10));
  await dialog.getByLabel('태그').fill('듣다, 강남권');
  await dialog.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('거래처를 등록했습니다.')).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/crm\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name })).toBeVisible();

  // 담당자 연락처
  await page.getByRole('button', { name: '추가', exact: true }).click();
  await page.getByLabel('연락처 이름').fill('이점장');
  await page.getByLabel('직함').fill('점장');
  await page.getByLabel('연락처 전화').fill('010-1234-5678');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(page.getByText('연락처를 추가했습니다.')).toBeVisible();
  await expect(page.getByText('이점장')).toBeVisible();

  // 응대 기록
  await page.getByLabel('응대 내용').fill('배경음악 채널 변경 문의 — 다음 주 방문 예정');
  await page.getByRole('button', { name: '기록 추가' }).click();
  await expect(page.getByText('응대 기록을 남겼습니다.')).toBeVisible();
  await expect(page.getByText('배경음악 채널 변경 문의 — 다음 주 방문 예정')).toBeVisible();

  // 계약 (종료 10일 전 → 만료 임박)
  const title = `배경음악 이용 계약 ${suffix}`;
  await page.getByRole('button', { name: '계약 추가' }).click();
  const cd = page.getByRole('dialog');
  await cd.getByLabel('계약명').fill(title);
  await cd.getByLabel('시작일').fill(kstPlus(-355));
  await cd.getByLabel('종료일').fill(kstPlus(10));
  await cd.getByLabel('계약 금액').fill('330000');
  await cd.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText(/계약을 등록했습니다\. \(CT-\d{4}-\d{4}\)/)).toBeVisible();
  await expect(page.getByRole('link', { name: title })).toBeVisible();

  // 계약 목록 — 만료 임박만
  await page.goto('/admin/crm/contracts');
  await page.getByRole('switch', { name: '만료 임박만' }).click();
  const row = page.getByRole('row', { name: new RegExp(title) });
  await expect(row).toBeVisible();
  await expect(row.getByText('D-10')).toBeVisible();
  await expect(row.getByText('₩330,000')).toBeVisible();

  // 상세 페이지 (알림 링크와 같은 주소)
  await row.getByRole('link', { name: title }).click();
  await expect(page).toHaveURL(/\/admin\/crm\/contracts\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByText('D-10')).toBeVisible();
});
