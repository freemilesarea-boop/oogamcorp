import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

const PASSWORD = 'SurveyPassw0rd!';

/** 초대 → 초대 수락(API) 으로 직원 계정을 만든다 (다른 spec 과 같은 초대 흐름) */
async function createEmployee(owner: Page, request: APIRequestContext, email: string, name: string) {
  const roles = await apiAs(owner, 'GET', '/settings/roles');
  const employeeRole = (roles.body as { id: string; key: string }[]).find((r) => r.key === 'EMPLOYEE')!;
  const inv = await apiAs(owner, 'POST', '/employees/invitations', { email, name, roleId: employeeRole.id });
  expect(inv.status).toBe(201);
  const token = new URL(inv.body.inviteUrl, 'http://x').searchParams.get('token')!;
  const res = await request.post('/api/v1/auth/accept-invitation', { data: { token, name, password: PASSWORD } });
  expect(res.ok()).toBeTruthy();
}

async function loggedIn(browser: Browser, email: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await loginAs(page, email, PASSWORD);
  return { ctx, page };
}

test('설문: 대표가 익명 설문을 만들고, 직원이 응답 → 3명 미만이면 결과 비공개, 3명이 되면 공개', async ({ page, browser, request }) => {
  const stamp = Date.now();
  const emails = [1, 2, 3].map((i) => `survey${i}-${stamp}@e2e.oogam`);
  await loginAs(page);
  for (const [i, email] of emails.entries()) await createEmployee(page, request, email, `설문직원${i + 1}`);

  // 1) 대표: 빌더에서 익명 설문 작성 후 시작
  const title = `E2E 익명 만족도 ${stamp}`;
  await page.goto('/admin/surveys');
  await page.getByRole('link', { name: '설문 만들기' }).click();
  await expect(page).toHaveURL(/\/admin\/surveys\/new$/);
  await page.getByLabel('제목').fill(title);
  await page.getByLabel('응답 방식').selectOption('ANONYMOUS');
  await expect(page.getByText(/응답과 응답자를 연결하지 않고 저장합니다/)).toBeVisible();
  await page.getByLabel('질문', { exact: true }).fill('점심 메뉴 만족도는?');
  await page.getByLabel('보기 1', { exact: true }).fill('좋음');
  await page.getByLabel('보기 2', { exact: true }).fill('보통');
  await page.getByRole('button', { name: '미리보기' }).click();
  await expect(page.getByText('미리보기입니다. 응답은 저장되지 않습니다.')).toBeVisible();
  await page.getByRole('button', { name: '편집으로' }).click();
  await page.getByRole('button', { name: '설문 시작' }).click();
  await expect(page).toHaveURL(/\/admin\/surveys\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('survey-title')).toHaveText(title);
  const surveyId = page.url().split('/').pop()!;

  // 2) 직원 1: 목록에서 설문을 열고 응답
  const e1 = await loggedIn(browser, emails[0]);
  await e1.page.goto('/admin/surveys');
  await e1.page.getByRole('link', { name: new RegExp(title) }).click();
  await e1.page.getByRole('radio', { name: '좋음' }).check();
  await e1.page.getByRole('button', { name: '제출' }).click();
  await expect(e1.page.getByTestId('survey-responded')).toBeVisible();
  await expect(e1.page.getByText('익명 설문이라 제출한 답변은 다시 보여드리지 않습니다.')).toBeVisible();

  // 3) 대표: 응답 1명 → 결과 비공개 문구
  await page.goto(`/admin/surveys/${surveyId}/results`);
  await expect(page.getByTestId('survey-results-locked')).toContainText('응답이 3명 이상일 때 공개됩니다');

  // 4) 직원 2·3 응답 (API)
  for (const email of emails.slice(1)) {
    const e = await loggedIn(browser, email);
    const detail = await apiAs(e.page, 'GET', `/surveys/${surveyId}`);
    const q = detail.body.questions[0];
    const r = await apiAs(e.page, 'POST', `/surveys/${surveyId}/responses`, { answers: [{ questionId: q.id, optionIds: [q.options[1].id] }] });
    expect(r.status).toBe(200);
    await e.ctx.close();
  }

  // 5) 대표: 3명이 되면 결과 공개
  await page.reload();
  await expect(page.getByTestId('survey-results-locked')).toHaveCount(0);
  await expect(page.getByText('3명').first()).toBeVisible();
  await expect(page.getByText('점심 메뉴 만족도는?')).toBeVisible();
  await expect(page.getByRole('link', { name: /엑셀/ })).toBeVisible();

  // 직원 1: 결과 공개 조건(마감 후)이 아니므로 결과 API 는 403
  const denied = await apiAs(e1.page, 'GET', `/surveys/${surveyId}/results`);
  expect(denied.status).toBe(403);
  await e1.ctx.close();
});
