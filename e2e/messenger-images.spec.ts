import { expect, test, type Page } from '@playwright/test';
import { loginAs } from './helpers';

/** 메신저 사진: 새 창 대신 화면 안 사진 보기 — 여러 장 넘기기·썸네일·Esc */

async function pngs(page: Page, labels: string[]) {
  const list = await page.evaluate((ls) => ls.map((l, i) => {
    const c = document.createElement('canvas');
    c.width = 640; c.height = 420;
    const g = c.getContext('2d')!;
    g.fillStyle = ['#e44', '#2a4', '#36c', '#c80'][i % 4]; g.fillRect(0, 0, 640, 420);
    g.fillStyle = '#fff'; g.font = 'bold 120px sans-serif'; g.fillText(l, 220, 260);
    return c.toDataURL('image/png').split(',')[1];
  }), labels);
  return list.map((b64, i) => ({ name: `사진${labels[i]}.png`, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') }));
}

test('메신저: 사진을 눌러 화면 안에서 넘겨 보기', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // 원본 다운로드 요청 (미리보기는 원본 대신 작은 썸네일을 받아야 한다)
  const originals: string[] = [];
  page.on('request', (r) => { if (/\/api\/v1\/files\/[0-9a-f-]{36}\/download/.test(r.url())) originals.push(r.url()); });
  await page.setViewportSize({ width: 1280, height: 860 });
  await loginAs(page);
  await page.goto('/admin/messenger');
  await expect(page.getByRole('heading', { name: '전체', exact: true })).toBeVisible();
  const box = page.getByLabel('메시지 입력');
  const log = page.getByRole('log', { name: '메시지 목록' });

  // 한 메시지에 사진 3장
  await page.locator('input[type=file]').setInputFiles(await pngs(page, ['1', '2', '3']));
  await expect(page.getByText('사진3.png').first()).toBeVisible();
  await box.fill('현장 사진 3장');
  await box.press('Enter');
  const multi = log.locator('[id^="msg-"]').filter({ hasText: '현장 사진 3장' });
  await expect(multi.getByRole('button', { name: /사진 크게 보기/ })).toHaveCount(3, { timeout: 20_000 });
  // 다른 메시지에 1장 더
  await page.locator('input[type=file]').setInputFiles(await pngs(page, ['4']));
  await expect(page.getByText('사진4.png').first()).toBeVisible();
  await box.fill('추가 사진');
  await box.press('Enter');
  await expect(log.locator('[id^="msg-"]').filter({ hasText: '추가 사진' }).getByRole('button', { name: /사진 크게 보기/ })).toHaveCount(1, { timeout: 20_000 });
  await page.waitForTimeout(500);

  // 말풍선 사진은 원본이 아니라 서버가 만든 작은 WebP 미리보기 (실제로 그려졌는지까지)
  const bubble = multi.getByRole('img', { name: '사진1.png' });
  await expect(bubble).toHaveAttribute('src', /\/api\/v1\/files\/[0-9a-f-]{36}\/thumb\?w=480$/);
  await expect(bubble).toHaveAttribute('srcset', /thumb\?w=480 1x, .*thumb\?w=960 2x/);
  await expect.poll(() => bubble.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
  const thumbRes = await page.request.get((await bubble.getAttribute('src'))!);
  expect(thumbRes.headers()['content-type']).toBe('image/webp');
  expect(thumbRes.headers()['cache-control']).toContain('immutable');

  // 첫 장 누르기 → 새 탭 없이 화면 안 사진 보기
  const pagesBefore = context.pages().length;
  await multi.getByRole('button', { name: '사진 크게 보기: 사진1.png' }).click();
  const viewer = page.getByRole('dialog', { name: /사진1\.png 미리보기/ });
  await expect(viewer).toBeVisible();
  expect(context.pages().length).toBe(pagesBefore);
  const count = page.getByTestId('lightbox-count');
  const total = Number((await count.textContent())!.split('/')[1].trim());
  expect(total).toBeGreaterThanOrEqual(4);
  const start = Number((await count.textContent())!.split('/')[0].trim());
  const big = viewer.getByRole('img', { name: '사진1.png' });
  await expect(big).toBeVisible();
  // 크게 보기도 1600px 미리보기 → 원본은 아직 받지 않았다
  await expect(big).toHaveAttribute('src', /thumb\?w=1600$/);
  await expect.poll(() => big.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
  expect(originals).toEqual([]);
  // 두 번 눌러 원본 크기로 볼 때만 원본
  await big.dblclick();
  await expect(viewer.getByRole('img', { name: '사진1.png' })).toHaveAttribute('src', /\/download\?disposition=inline$/);
  await viewer.getByRole('img', { name: '사진1.png' }).dblclick();
  await expect(viewer.getByRole('img', { name: '사진1.png' })).toHaveAttribute('src', /thumb\?w=1600$/);

  // → 다음 사진, 다음 버튼, 썸네일
  await page.keyboard.press('ArrowRight');
  await expect(count).toHaveText(`${start + 1} / ${total}`);
  await expect(page.getByRole('dialog', { name: /사진2\.png 미리보기/ })).toBeVisible();
  await page.getByRole('button', { name: '다음' }).click();
  await expect(page.getByRole('dialog', { name: /사진3\.png 미리보기/ })).toBeVisible();
  await page.getByRole('option', { name: /사진4\.png/ }).last().click();
  await expect(page.getByRole('dialog', { name: /사진4\.png 미리보기/ })).toBeVisible();
  await expect(page.getByRole('dialog').getByText(/· /).first()).toBeVisible(); // 보낸 사람 · 시간
  await page.screenshot({ path: 'test-results/messenger-image-viewer.png' });
  await page.getByRole('button', { name: '이전' }).click();
  await expect(page.getByRole('dialog', { name: /사진3\.png 미리보기/ })).toBeVisible();

  // Esc 닫기
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await multi.screenshot({ path: 'test-results/messenger-image-grid.png' });
  expect(errors).toEqual([]);
});
