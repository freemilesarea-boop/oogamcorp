import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

test('프로젝트: 간트 보기로 바꾸면 업무 막대와 선행 관계 화살표가 보인다', async ({ page }) => {
  await loginAs(page);
  const key = `G${Date.now().toString(36).toUpperCase().slice(-6)}`;
  const project = await apiAs(page, 'POST', '/projects', { name: `간트 E2E ${key}`, key, startDate: '2026-12-01', endDate: '2026-12-31' });
  expect(project.status).toBe(201);
  const projectId = project.body.id as string;
  const a = await apiAs(page, 'POST', '/tasks', { projectId, title: '설계 단계', startDate: '2026-12-07', dueDate: '2026-12-11' });
  const b = await apiAs(page, 'POST', '/tasks', { projectId, title: '개발 단계', startDate: '2026-12-10', dueDate: '2026-12-18' });
  await apiAs(page, 'POST', '/tasks', { projectId, title: '일정 미정 업무' });
  expect((await apiAs(page, 'POST', `/tasks/${b.body.id}/dependencies`, { dependsOnId: a.body.id })).status).toBe(201);

  await page.goto(`/admin/projects/${projectId}`);
  await page.getByRole('tab', { name: '간트' }).click();
  const gantt = page.getByTestId('gantt');
  await expect(gantt).toBeVisible();
  await expect(gantt.getByTestId('gantt-bar')).toHaveCount(2);
  await expect(gantt.getByRole('button', { name: /설계 단계: 2026-12-07 ~ 2026-12-11/ })).toBeVisible();
  // 개발 단계가 설계 마감 전에 시작 → 빨간 화살표
  await expect(gantt.getByTestId('gantt-dependency')).toHaveAttribute('data-conflict', 'true');
  await expect(page.getByText('일정 없음 (1)')).toBeVisible();

  // 오른쪽 끝을 2일(일 단위: 32px/일) 끌면 마감일 변경
  const bar = gantt.getByRole('button', { name: /설계 단계:/ });
  const box = (await bar.boundingBox())!;
  await page.mouse.move(box.x + box.width - 3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 30, box.y + box.height / 2, { steps: 5 });
  await page.mouse.move(box.x + box.width + 61, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(gantt.getByRole('button', { name: /설계 단계: 2026-12-07 ~ 2026-12-13/ })).toBeVisible();
  await expect.poll(async () => (await apiAs(page, 'GET', `/tasks/${a.body.id}`)).body.dueDate?.slice(0, 10)).toBe('2026-12-13');
  await page.getByRole('button', { name: '주', exact: true }).click();
  await expect(gantt.getByTestId('gantt-bar')).toHaveCount(2);
});
