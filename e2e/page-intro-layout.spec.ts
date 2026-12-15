import { expect, test, type Page } from '@playwright/test';
import { loginAs } from './helpers';

/** 페이지 상단 배치: 회사 소개 설명글을 왼쪽·가운데로 → 게시 → /about 반영 */

async function saveAndPublish(page: Page) {
  await page.getByRole('button', { name: '초안 저장' }).click();
  await expect(page.getByText('초안을 저장했습니다.').last()).toBeVisible();
  await page.getByRole('button', { name: '게시', exact: true }).click();
  await expect(page.getByText('게시했습니다.').last()).toBeVisible();
}

test('회사 소개 상단 배치: 왼쪽 정렬·가운데 정렬·기본으로 되돌리기', async ({ page, browser }) => {
  await loginAs(page);
  await page.goto('/admin/cms/pages?key=about');
  await page.getByLabel('리드 문구').fill('AI를 기반으로 교육, 콘텐츠, 기술 분야에서 새로운 비즈니스를 만들어가는 기업, 오감(OOGAM)입니다.');
  await page.getByLabel('상단 배치 (설명글 위치)').selectOption('left');
  await page.getByLabel('설명글 너비').selectOption('wide');
  // 편집 화면 미리보기에도 반영
  await expect(page.locator('[aria-hidden] section[data-intro-layout="left"]').first()).toBeVisible();
  await saveAndPublish(page);

  const anon = await browser.newContext({ viewport: { width: 1440, height: 700 } });
  const pub = await anon.newPage();
  await pub.goto(new URL('/about', page.url()).toString());
  const intro = pub.locator('section[data-intro-layout="left"]');
  await expect(intro).toBeVisible();
  const h1 = await intro.locator('h1').boundingBox();
  const lead = await intro.locator('p').last().boundingBox();
  expect(Math.abs((lead?.x ?? 0) - (h1?.x ?? 999))).toBeLessThan(4);
  await pub.waitForTimeout(1500);
  await pub.screenshot({ path: 'test-results/intro-left.png' });

  await page.getByLabel('상단 배치 (설명글 위치)').selectOption('center');
  await saveAndPublish(page);
  await pub.reload();
  await expect(pub.locator('section[data-intro-layout="center"]')).toBeVisible();
  await pub.waitForTimeout(1500);
  await pub.screenshot({ path: 'test-results/intro-center.png' });

  await page.getByLabel('상단 배치 (설명글 위치)').selectOption('split');
  await page.getByLabel('설명글 너비').selectOption('normal');
  await saveAndPublish(page);
  await pub.reload();
  await expect(pub.locator('section[data-intro-layout="split"]')).toBeVisible();
  await anon.close();
});
