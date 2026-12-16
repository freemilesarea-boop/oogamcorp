import { expect, test, type Page } from '@playwright/test';
import { loginAs } from './helpers';

/**
 * 섹션 문구 정밀 편집:
 *  - 사업 영역: 본문 왼쪽 "01 — Business Areas" 라벨, 카드 목록·하단 문의 띠 문구
 *  - 홈: 브랜드 섹션 제목·설명글·번호 숨기기
 */

const f = (page: Page, id: string) => page.locator(`[id="pf-${id}"]`);

async function saveAndPublish(page: Page) {
  await page.getByRole('button', { name: '초안 저장' }).click();
  await expect(page.getByText('초안을 저장했습니다.').last()).toBeVisible();
  await page.getByRole('button', { name: '게시', exact: true }).click();
  await expect(page.getByText('게시했습니다.').last()).toBeVisible();
}

test('사업 영역: 본문 왼쪽 라벨·카드 목록·문의 띠 문구', async ({ page, browser }) => {
  await loginAs(page);
  await page.goto('/admin/cms/pages?key=business');
  const body = page.locator('textarea#pf-body');
  await expect(body).toBeVisible();
  await body.fill('개인과 기업을 대상으로 AI 활용 교육을 진행합니다.\n\n세 가지 사업 영역은 유기적으로 연결됩니다.');
  // 비워 두면 기본 라벨 — 입력칸에 기본 문구 안내
  await expect(f(page, 'bodySection.label')).toHaveAttribute('placeholder', '비우면: Business Areas');
  await f(page, 'areasSection.heading').fill('세 가지 사업 영역');
  await f(page, 'ctaSection.heading').fill('OOGAM과 함께 만들어 가요.');
  await f(page, 'ctaSection.linkLabel').fill('상담 신청');
  await saveAndPublish(page);

  const anon = await browser.newContext({ viewport: { width: 1440, height: 1400 } });
  const pub = await anon.newPage();
  await pub.goto(new URL('/business', page.url()).toString());
  const label = pub.getByText('Business Areas', { exact: true }).first();
  const text = pub.getByText('개인과 기업을 대상으로');
  await expect(label).toBeVisible();
  await expect(text).toBeVisible();
  const lb = await label.boundingBox();
  const tb = await text.boundingBox();
  // 라벨이 본문 왼쪽, 같은 높이 근처
  expect((lb?.x ?? 999) + (lb?.width ?? 0)).toBeLessThan(tb?.x ?? 0);
  expect(Math.abs((lb?.y ?? 0) - (tb?.y ?? 999))).toBeLessThan(40);
  await expect(pub.getByRole('heading', { name: '세 가지 사업 영역' })).toBeVisible();
  await expect(pub.getByText('OOGAM과 함께 만들어 가요.')).toBeVisible();
  await expect(pub.getByRole('link', { name: /상담 신청/ })).toBeVisible();
  await pub.waitForTimeout(800);
  await label.scrollIntoViewIfNeeded();
  await pub.evaluate(() => window.scrollBy(0, -260));
  await pub.screenshot({ path: 'test-results/business-labeled-body.png' });
  await anon.close();
});

test('홈: 브랜드 섹션 제목·설명글·번호 숨기기', async ({ page, browser }) => {
  await loginAs(page);
  await page.goto('/admin/cms/pages?key=home');
  const heading = f(page, 'brandsSection.heading');
  await expect(heading).toBeVisible();
  await expect(heading).toHaveAttribute('placeholder', '비우면: OOGAM과 함께하는 브랜드');
  await heading.fill('OOGAM이 하고 있는 일');
  await f(page, 'brandsSection.label').fill('Our Work');
  await f(page, 'brandsSection.description').fill('교육, 음악, 기술 — 직접 만들고 운영하는 서비스입니다.');
  await page.locator('fieldset', { hasText: '브랜드 섹션' }).getByLabel('섹션 번호(01, 02…) 숨기기').check();
  await saveAndPublish(page);

  const anon = await browser.newContext({ viewport: { width: 1440, height: 1100 } });
  const pub = await anon.newPage();
  await pub.goto(new URL('/', page.url()).toString());
  const h2 = pub.getByRole('heading', { name: 'OOGAM이 하고 있는 일' });
  await expect(h2).toBeVisible();
  await expect(pub.getByText('OOGAM과 함께하는 브랜드')).toHaveCount(0);
  await expect(pub.getByText('교육, 음악, 기술 — 직접 만들고 운영하는 서비스입니다.')).toBeVisible();
  const section = pub.locator('section', { has: h2 });
  await expect(section.getByText('Our Work')).toBeVisible();
  // 번호 숨김: 라벨 줄에 숫자 없음
  await expect(section.locator('p', { hasText: 'Our Work' }).locator('.tabular-nums')).toHaveCount(0);
  await pub.waitForTimeout(800);
  await h2.scrollIntoViewIfNeeded();
  await pub.evaluate(() => window.scrollBy(0, -200));
  await pub.screenshot({ path: 'test-results/home-brands-text.png' });
  await anon.close();
});
