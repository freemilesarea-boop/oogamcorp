import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

test('업무 자동화: 템플릿으로 규칙을 만들고 테스트 실행 → 업무 완료 사건이 실행 기록에 남는다', async ({ page }) => {
  const stamp = Date.now();
  await loginAs(page);

  // 1) 템플릿 갤러리에서 "업무 완료 시 요청자에게 알림" 으로 시작
  await page.goto('/admin/automations');
  await expect(page.getByRole('heading', { name: '업무 자동화' })).toBeVisible();
  await page.getByRole('tab', { name: '템플릿' }).click();
  const gallery = page.getByTestId('template-gallery');
  const card = gallery.locator('div', { hasText: '업무 완료 시 요청자에게 알림' }).filter({ has: page.getByRole('link', { name: '이 템플릿으로 만들기' }) }).last();
  await card.getByRole('link', { name: '이 템플릿으로 만들기' }).click();
  await expect(page).toHaveURL(/\/admin\/automations\/new\?preset=task-done-requester/);
  await expect(page.getByTestId('trigger-select')).toHaveValue('task.status_changed');

  const name = `E2E 업무 완료 알림 ${stamp}`;
  await page.getByTestId('rule-name').fill(name);

  // 2) 테스트 실행 (부작용 없음)
  await page.getByTestId('dry-run').click();
  await expect(page.getByTestId('dry-run-result')).toContainText('실제로는 아무것도 하지 않았습니다');

  // 3) 저장 → 상세 화면
  await page.getByTestId('save-rule').click();
  await expect(page).toHaveURL(/\/admin\/automations\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('rule-title')).toHaveText(name);
  const ruleId = page.url().split('/').pop()!;

  // 4) 사건 발생: 업무를 만들고 완료로 바꾼다
  const key = `A${stamp.toString(36).toUpperCase().slice(-6)}`;
  const project = await apiAs(page, 'POST', '/projects', { name: `자동화 E2E ${key}`, key });
  expect(project.status).toBe(201);
  const task = await apiAs(page, 'POST', '/tasks', { projectId: project.body.id, title: `자동화 대상 업무 ${stamp}` });
  expect(task.status).toBe(201);
  const done = await apiAs(page, 'PATCH', `/tasks/${task.body.id}`, { status: 'DONE' });
  expect(done.status).toBe(200);

  // 5) 실행 기록에 성공으로 남는다 (요청 직후 실행되므로 짧게 폴링)
  await expect.poll(async () => {
    const runs = await apiAs(page, 'GET', `/automations/rules/${ruleId}/runs`);
    return runs.body?.items?.[0]?.status;
  }, { timeout: 15_000 }).toBe('SUCCESS');
  await page.reload();
  const history = page.getByTestId('run-history');
  await expect(history).toBeVisible();
  await expect(history).toContainText('성공');

  // 6) 목록에 규칙이 보인다
  await page.goto('/admin/automations');
  await expect(page.getByTestId('rule-list')).toContainText(name);

  // 정리: 규칙 삭제
  expect((await apiAs(page, 'DELETE', `/automations/rules/${ruleId}`)).status).toBe(200);
});
