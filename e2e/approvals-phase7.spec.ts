import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

test('전자결재: 양식·규정 화면, 결재 작성에서 양식 선택 → 종류·제목·내용 채움 + 전결 규정 표시', async ({ page }) => {
  await loginAs(page);
  const stamp = Date.now();
  const tpl = await apiAs(page, 'POST', '/approvals/settings/templates', {
    name: `계약 검토 ${stamp}`, type: 'CONTRACT', description: '외부 계약 체결 전 검토', titleTemplate: '[계약] ', bodyTemplate: '1. 계약 상대\n2. 계약 기간\n3. 주요 조건',
  });
  expect(tpl.status).toBe(201);
  const rule = await apiAs(page, 'POST', '/approvals/settings/rules', { name: `계약 전결 ${stamp}`, type: 'CONTRACT', steps: [{ kind: 'DEPT_HEAD' }] });
  expect(rule.status).toBe(201);

  // 관리 화면
  await page.goto('/admin/approvals');
  await page.getByRole('link', { name: '양식·규정' }).click();
  await expect(page.getByRole('heading', { name: '결재 양식·전결 규정' })).toBeVisible();
  await expect(page.getByText(`계약 검토 ${stamp}`)).toBeVisible();
  await page.getByRole('tab', { name: '전결 규정' }).click();
  await expect(page.getByText(`계약 전결 ${stamp}`)).toBeVisible();

  // 결재 작성에서 양식 선택
  await page.goto('/admin/approvals');
  await page.getByRole('button', { name: '결재 작성' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('결재 양식').selectOption({ label: `계약 검토 ${stamp} (계약 검토)` });
  await expect(dialog.getByLabel('문서 종류')).toHaveValue('CONTRACT');
  await expect(dialog.getByLabel('제목')).toHaveValue('[계약] ');
  await expect(dialog.getByLabel('내용')).toHaveValue(/계약 상대/);
  await expect(dialog.getByTestId('approval-rule')).toContainText(`전결 규정: 계약 전결 ${stamp}`);
  await dialog.getByRole('button', { name: '취소' }).click();

  await apiAs(page, 'PATCH', `/approvals/settings/rules/${rule.body.id}`, { isActive: false });
});
