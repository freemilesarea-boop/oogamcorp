import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

test('데이터베이스: 행 여러 개 선택 삭제 → 되돌리기, 데이터베이스 삭제 → 휴지통에서 복원', async ({ page }) => {
  await loginAs(page);
  const name = `삭제 E2E ${Date.now().toString(36)}`;
  const db = await apiAs(page, 'POST', '/databases', { name });
  expect(db.status).toBe(201);
  const dbId = db.body.id as string;
  for (let i = 0; i < 3; i++) await apiAs(page, 'POST', `/databases/${dbId}/rows`, { cells: {} });

  await page.goto(`/admin/databases/${dbId}`);
  await expect(page.getByLabel('행 선택')).toHaveCount(3);
  // 행 삭제 버튼은 마우스를 올리지 않아도 DOM 에 있고 터치 기기에서 보인다
  await expect(page.getByRole('button', { name: '행 삭제' })).toHaveCount(3);

  await page.getByLabel('이 페이지의 행 모두 선택').check();
  await expect(page.getByText('3개 선택')).toBeVisible();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: '선택 삭제' }).click();
  await expect(page.getByText('3개 행을 삭제했습니다.')).toBeVisible();
  await expect(page.getByLabel('행 선택')).toHaveCount(0);
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(page.getByLabel('행 선택')).toHaveCount(3);

  await page.getByRole('button', { name: '데이터베이스 메뉴' }).click();
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('menuitem', { name: '데이터베이스 삭제' }).click();
  await expect(page).toHaveURL(/\/admin\/databases$/);
  await expect(page.getByRole('link', { name: new RegExp(name) })).toHaveCount(0);

  await page.getByRole('button', { name: '휴지통' }).click();
  const dialog = page.getByRole('dialog', { name: '휴지통' });
  await expect(dialog.getByText(name)).toBeVisible();
  await dialog.getByRole('listitem').filter({ hasText: name }).getByRole('button', { name: '복원' }).click();
  await expect(page.getByText('데이터베이스를 복원했습니다.')).toBeVisible();
  await dialog.getByRole('button', { name: '닫기' }).first().click();
  await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible();
});
