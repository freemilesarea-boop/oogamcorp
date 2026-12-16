import { expect, test, type Page } from '@playwright/test';
import { loginAs } from './helpers';

/** 글씨 크기: 미리보기에서 글씨를 골라 손잡이 끌기·−/+ → 게시 → 공개 사이트 반영 → 되돌리기 */

async function saveAndPublish(page: Page) {
  await page.getByRole('button', { name: '초안 저장' }).click();
  await expect(page.getByText('초안을 저장했습니다.').last()).toBeVisible();
  await page.getByRole('button', { name: '게시', exact: true }).click();
  await expect(page.getByText('게시했습니다.').last()).toBeVisible();
}

test('사업 영역: 제목을 끌어서 키우고 설명글은 −로 줄이기', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAs(page);
  await page.goto('/admin/cms/pages?key=business');
  await page.locator('[id="pf-lead"]').fill('AI 교육, AI 음악 미디어, AI 기술 개발 — 세 가지 사업 영역');

  const preview = page.getByTestId('draft-preview');
  await page.getByRole('button', { name: /글씨 크기 조절/ }).click();
  const title = preview.locator('[data-text-slot="title"]');
  const before = (await title.boundingBox())!;
  await title.click();
  await expect(page.getByRole('toolbar', { name: '페이지 제목 글씨 크기' })).toBeVisible();

  // 손잡이를 오른쪽·아래로 125px 씩 → +100% (200%)
  const handle = page.getByRole('slider', { name: /페이지 제목 글씨 크기 손잡이/ });
  const hb = (await handle.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(hb.x + 60, hb.y + 60, { steps: 5 });
  await page.mouse.move(hb.x + hb.width / 2 + 125, hb.y + hb.height / 2 + 125, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('text-size-value')).toHaveText('200%');
  const after = (await title.boundingBox())!;
  expect(after.height).toBeGreaterThan(before.height * 1.6);

  // 설명글: − 두 번 → 90%
  await preview.locator('[data-text-slot="lead"]').click();
  await page.getByRole('button', { name: '글씨 작게' }).click();
  await page.getByRole('button', { name: '글씨 작게' }).click();
  await expect(page.getByTestId('text-size-value')).toHaveText('90%');

  // 폼 목록에도 표시
  await expect(page.getByRole('slider', { name: '페이지 제목 글씨 크기', exact: true })).toHaveValue('200');
  await expect(page.getByRole('slider', { name: '설명글(리드) 글씨 크기', exact: true })).toHaveValue('90');
  await page.screenshot({ path: 'test-results/text-size-editor.png' });
  await saveAndPublish(page);

  const anon = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pub = await anon.newPage();
  await pub.goto(new URL('/business', page.url()).toString());
  const h1 = pub.locator('h1 [data-text-slot="title"]');
  await expect(h1).toHaveAttribute('style', /font-size:\s*2em/);
  const base = await pub.locator('h1').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const scaled = await h1.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(scaled / base).toBeCloseTo(2, 1);
  await expect(pub.locator('[data-text-slot="lead"]')).toHaveAttribute('style', /font-size:\s*0\.9em/);
  await pub.screenshot({ path: 'test-results/text-size-public.png' });

  // 되돌리기
  await page.getByRole('button', { name: '모두 기본 크기로' }).click();
  await expect(page.getByText('모든 글씨가 기본 크기입니다.')).toBeVisible();
  await saveAndPublish(page);
  await pub.reload();
  await expect(pub.locator('h1 [data-text-slot="title"]')).not.toHaveAttribute('style', /font-size/);
  await anon.close();
});

test('홈: 브랜드 섹션 제목을 + 로 키우고, 미리보기 링크는 눌리지 않는다', async ({ page, browser }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await loginAs(page);
  await page.goto('/admin/cms/pages?key=home');
  const preview = page.getByTestId('draft-preview');
  await page.getByRole('button', { name: /글씨 크기 조절/ }).click();
  const heading = preview.locator('[data-text-slot="brandsSection.heading"]');
  await heading.scrollIntoViewIfNeeded();
  await heading.click();
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: '글씨 크게' }).click();
  await expect(page.getByTestId('text-size-value')).toHaveText('120%');
  // 미리보기 안 링크를 눌러도 이동하지 않는다
  const url = page.url();
  await preview.locator('a').first().click({ force: true });
  expect(page.url()).toBe(url);
  await saveAndPublish(page);

  const anon = await browser.newContext();
  const pub = await anon.newPage();
  await pub.goto(new URL('/', page.url()).toString());
  await expect(pub.locator('[data-text-slot="brandsSection.heading"]')).toHaveAttribute('style', /font-size:\s*1\.2em/);

  await page.getByRole('button', { name: '브랜드 섹션 · 제목 기본 크기로' }).click();
  await saveAndPublish(page);
  await anon.close();
});
