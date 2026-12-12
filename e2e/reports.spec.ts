import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

test('외부 연동 토큰 발급 → 토큰으로 리포트 전송 → 받은 리포트에서 확인 → 토큰 폐기', async ({ page, request }) => {
  await loginAs(page);
  const suffix = Date.now().toString(36);

  await page.goto('/admin/settings/integrations');
  await page.getByRole('button', { name: '토큰 만들기' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('이름').fill(`E2E 루틴 ${suffix}`);
  await dialog.getByLabel('기본 출처').fill('듣다');
  await dialog.getByRole('button', { name: '만들기' }).click();
  await expect(dialog.getByText('이 창을 닫으면 다시 볼 수 없습니다.')).toBeVisible();
  const token = await dialog.getByLabel('발급된 토큰').inputValue();
  expect(token).toMatch(/^oog_[0-9a-f]{40}$/);
  await dialog.getByRole('button', { name: '닫기' }).first().click();
  await expect(page.getByRole('cell', { name: new RegExp(`E2E 루틴 ${suffix}`) })).toBeVisible();
  // 목록에는 원문이 다시 나타나지 않는다
  await expect(page.getByText(token)).toHaveCount(0);

  const title = `매장 재생 점검 ${suffix}`;
  const res = await request.post('/api/v1/integrations/reports', {
    headers: { 'X-Oogam-Token': token },
    data: { severity: 'warning', kind: 'store_check', title, body: '## 결과\n\n| 매장 | 상태 |\n|---|---|\n| 강남점 | 응답 없음 |', link: 'https://example.com/run/1' },
  });
  expect(res.status()).toBe(201);
  const { id } = await res.json();

  await page.goto('/admin/reports');
  const item = page.getByRole('button', { name: new RegExp(title) });
  await expect(item).toBeVisible();
  await item.click();
  await expect(page).toHaveURL(new RegExp(`id=${id}`));
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByRole('cell', { name: '강남점' })).toBeVisible();
  await expect(page.getByRole('link', { name: '원문 열기' })).toHaveAttribute('rel', 'noopener noreferrer');

  // 알림 링크(?id=)로 바로 열기
  await page.goto(`/admin/reports?id=${id}`);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();

  // 9단계: 처리 상태 변경 + 메모 → 기록 타임라인에 남는다
  await page.getByLabel('처리 상태').last().selectOption('IN_PROGRESS');
  await expect(page.getByText("상태를 '처리 중'(으)로 바꿨습니다.")).toBeVisible();
  const timeline = page.getByRole('list', { name: '기록 목록' });
  await expect(timeline.getByText('상태 변경: 신규 → 처리 중')).toBeVisible();
  await page.getByPlaceholder('확인한 내용이나 조치 사항을 남기세요.').fill(`매장에 전화 확인 ${suffix}`);
  await page.getByRole('button', { name: '메모 남기기' }).click();
  await expect(timeline.getByText(`매장에 전화 확인 ${suffix}`)).toBeVisible();
  // 목록 행에도 상태가 보이고, '열린 것' 빠른 필터에 남는다
  await page.getByRole('group', { name: '빠른 필터' }).getByRole('button', { name: '열린 것' }).click();
  await expect(page.getByRole('button', { name: new RegExp(`처리 중.*${title}`) })).toBeVisible();

  // 폐기 후에는 거부
  await page.goto('/admin/settings/integrations');
  await page.getByRole('row', { name: new RegExp(`E2E 루틴 ${suffix}`) }).getByRole('button', { name: '폐기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '폐기' }).click();
  await expect(page.getByText('토큰을 폐기했습니다.')).toBeVisible();
  const denied = await request.post('/api/v1/integrations/reports', { headers: { 'X-Oogam-Token': token }, data: { title: '폐기 후' } });
  expect(denied.status()).toBe(401);
});
