import { expect, test, type Page } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 회의록: 캘린더 일정에서 불러오기 → 내용·결정·할 일·링크·사진 → 공유 → 할 일 업무 등록 */
async function png(page: Page) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 400; c.height = 300;
    const g = c.getContext('2d')!;
    g.fillStyle = '#eee'; g.fillRect(0, 0, 400, 300);
    g.fillStyle = '#333'; g.font = 'bold 40px sans-serif'; g.fillText('BOARD', 120, 160);
    return c.toDataURL('image/png').split(',')[1];
  });
  return { name: 'whiteboard.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') };
}

test('회의록: 일정에서 불러와 작성·공유하고 할 일을 업무로 등록', async ({ page }) => {
  await loginAs(page);
  const title = `E2E 주간 회의 ${Date.now().toString(36)}`;
  const start = new Date(Date.now() - 3_600_000);
  const ev = await apiAs(page, 'POST', '/calendar/events', {
    title, location: '3층 회의실', startAt: start.toISOString(), endAt: new Date(start.getTime() + 3_600_000).toISOString(),
  });
  expect(ev.status).toBe(201);

  await page.goto('/admin/meetings');
  await expect(page.getByRole('heading', { name: '회의록', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '일정에서 불러오기' }).click();
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(title) }).click();
  await expect(page).toHaveURL(/\/admin\/meetings\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel('회의 제목')).toHaveValue(title);
  await expect(page.getByLabel('장소')).toHaveValue('3층 회의실');

  await page.getByLabel('안건').fill('1. 12월 캠페인 결과\n2. 1월 계획');
  await page.getByLabel('회의 내용').fill('전환 25% 증가, CS 응답시간은 늘어남');
  await page.getByLabel('결정 사항').fill('1월 광고 예산 10% 증액');
  await page.getByLabel('외부 참석자').fill('대행사 김OO');

  await page.getByRole('button', { name: '할 일 추가' }).click();
  await page.getByLabel('1번 할 일', { exact: true }).fill('1월 광고안 작성');
  await page.getByLabel('1번 담당자').selectOption({ label: '최고관리자' });
  await page.getByLabel('1번 마감일').fill('2026-12-31');
  await page.getByRole('button', { name: '할 일 추가' }).click();
  await page.getByLabel('2번 할 일', { exact: true }).fill('예산 품의 올리기');

  await page.getByRole('button', { name: '링크 추가' }).click();
  await page.getByLabel('링크 1 이름').fill('캠페인 리포트');
  await page.getByLabel('링크 1 주소').fill('https://ads.example.com/report');

  await page.getByRole('button', { name: '저장', exact: true }).first().click();
  await expect(page.getByText('저장했습니다.').last()).toBeVisible();

  await page.getByLabel('사진·파일 선택').setInputFiles(await png(page));
  await expect(page.getByRole('img', { name: 'whiteboard.png' })).toBeVisible();

  await page.getByRole('button', { name: '참석자에게 공유' }).click();
  await expect(page.getByText('참석자에게 회의록을 공유했습니다.').last()).toBeVisible();
  await expect(page.getByText('공유됨').first()).toBeVisible();

  await page.getByRole('button', { name: /할 일 2건 모두 업무로 등록/ }).click();
  await expect(page.getByText('업무 2건을 등록했습니다.', { exact: false }).last()).toBeVisible();
  const items = page.getByTestId('action-item-editor');
  await expect(items.nth(0)).toContainText('업무 · 시작 전');
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.setViewportSize({ width: 1280, height: 1900 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/meeting-detail.png' });
  await page.setViewportSize({ width: 1280, height: 720 });

  // 목록·검색
  await page.goto('/admin/meetings');
  await page.getByLabel('회의록 검색').fill('예산 10%');
  const row = page.getByRole('list', { name: '회의록 목록' }).getByRole('link').first();
  await expect(row).toContainText(title);
  await expect(row).toContainText('할 일 0/2 완료');
  await page.screenshot({ path: 'test-results/meeting-list.png', fullPage: true });

  // 내 업무에 들어갔다
  await page.goto('/admin/my-tasks');
  await expect(page.getByText('1월 광고안 작성').first()).toBeVisible();
});
