import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

test('Ctrl+K 검색 팔레트 → 검색 → 키보드로 결과 열기 → 전체 결과 화면 탭', async ({ page }) => {
  await loginAs(page);
  const suffix = Date.now().toString(36).toUpperCase();
  const key = `S${suffix.slice(-6)}`;
  const project = await apiAs(page, 'POST', '/projects', { name: `오감검색 프로젝트 ${suffix}`, key });
  expect(project.status).toBe(201);
  const task = await apiAs(page, 'POST', '/tasks', { title: `오감검색 업무 ${suffix}`, projectId: project.body.id });
  expect(task.status).toBe(201);

  // 팔레트 열기 (Ctrl+K)
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: '통합 검색' });
  await expect(palette).toBeVisible();
  const input = palette.getByRole('combobox', { name: '통합 검색어' });
  await expect(input).toBeFocused();

  // 부분 일치(가운데 두 글자 + 접미어)로 검색 → 강조 표시
  await input.fill(`감검색 프로젝트 ${suffix}`);
  const option = palette.getByRole('option', { name: new RegExp(`프로젝트: \\[${key}\\] 오감검색 프로젝트 ${suffix}`) });
  await expect(option).toBeVisible();
  await expect(option.locator('mark').first()).toBeVisible();
  // 첫 결과가 선택된 상태 → Enter 로 이동
  await expect(option).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/admin/projects/${project.body.id}$`));
  await expect(palette).toBeHidden();

  // 다시 열면 최근 검색어가 보인다 → 클릭하면 입력란에 채워진다
  await page.keyboard.press('Control+k');
  await expect(input).toHaveValue('');
  const recent = palette.getByRole('option', { name: new RegExp(`감검색 프로젝트 ${suffix}`) });
  await expect(recent).toBeVisible();
  await recent.click();
  await expect(input).toHaveValue(`감검색 프로젝트 ${suffix}`);

  // 2글자 한국어 + 유형 칩(업무) → 화살표로 "전체 결과 보기" 선택
  await input.fill('오감');
  await palette.getByRole('button', { name: '업무' }).click();
  await expect(palette.getByRole('option', { name: new RegExp(`업무: 오감검색 업무 ${suffix}`) })).toBeVisible();
  await input.press('ArrowUp'); // 마지막 항목(전체 결과 보기)으로 순환
  await expect(palette.getByRole('option', { name: /전체 결과 보기/ })).toHaveAttribute('aria-selected', 'true');
  await input.press('Enter');
  await expect(page).toHaveURL(/\/admin\/search\?q=%EC%98%A4%EA%B0%90&type=tasks/);

  // 결과 화면: 유형 탭 + 결과 목록 + 전체 탭
  await expect(page.getByRole('tab', { name: /업무/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('link', { name: new RegExp(`오감검색 업무 ${suffix}`) })).toBeVisible();
  await page.getByRole('tab', { name: /전체/ }).click();
  await expect(page).toHaveURL(/\/admin\/search\?q=%EC%98%A4%EA%B0%90$/);
  await expect(page.getByRole('heading', { name: /프로젝트/ })).toBeVisible();
  await page.getByRole('link', { name: new RegExp(`오감검색 업무 ${suffix}`) }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/projects/${project.body.id}\\?task=${task.body.id}`));
});
