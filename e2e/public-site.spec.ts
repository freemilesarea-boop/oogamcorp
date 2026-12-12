import { expect, test } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 10단계: 공개 사이트 — 문의 접수 → 관리자 처리, SEO(robots·sitemap·JSON-LD·OG), 게시/중단 즉시 반영 */

test('문의 접수 → 관리자 문의 목록에 표시 → 담당자·상태 변경 → 거래처로 등록', async ({ page }) => {
  const name = `문의자 ${Date.now().toString(36)}`;
  await page.goto('/contact');
  await page.getByRole('textbox', { name: '이름', exact: true }).fill(name);
  await page.getByRole('textbox', { name: '이메일', exact: true }).fill('visitor@example.com');
  await page.getByRole('textbox', { name: '회사·소속' }).fill(`${name} 상사`);
  await page.getByRole('textbox', { name: '문의 내용' }).fill('홈페이지 제작 관련 상담을 요청드립니다. 연락 부탁드립니다.');
  // 개인정보 동의 없이 제출하면 클라이언트에서 막힌다
  await page.getByRole('button', { name: '문의 보내기' }).click();
  await expect(page.getByText('개인정보 수집·이용에 동의해 주세요.')).toBeVisible();
  await page.getByRole('checkbox').check();
  // 사람의 작성 시간(서버 최소 3초)을 넘긴 뒤 제출
  await page.waitForTimeout(3500);
  await page.getByRole('button', { name: '문의 보내기' }).click();
  const done = page.getByRole('heading', { name: '문의가 접수되었습니다.' });
  await expect(done).toBeVisible();
  await expect(done).toBeFocused();

  await loginAs(page);
  await page.goto('/admin/cms/inquiries');
  const row = page.getByRole('row', { name: new RegExp(name) });
  await expect(row).toBeVisible();
  await expect(row.getByText('새 문의')).toBeVisible();
  await row.getByRole('button', { name }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByText('홈페이지 제작 관련 상담')).toBeVisible();
  await drawer.getByLabel('처리 상태').selectOption('IN_PROGRESS');
  await drawer.getByLabel('담당자').selectOption({ index: 1 });
  await drawer.getByLabel('내부 메모 (문의자에게 공개되지 않음)').fill('전화로 일정 조율 예정');
  await drawer.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('저장했습니다.')).toBeVisible();

  page.once('dialog', (d) => void d.accept());
  await drawer.getByRole('button', { name: '거래처로 등록' }).click();
  await expect(page.getByText('거래처(잠재)로 등록했습니다.')).toBeVisible();
  await expect(drawer.getByRole('link', { name: `${name} 상사` })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('row', { name: new RegExp(name) }).getByText('확인')).toBeVisible();

  // 보관하면 기본 목록에서 숨김, '전체 상태' 에서는 표시
  await page.getByRole('row', { name: new RegExp(name) }).getByRole('button', { name }).click();
  await page.getByRole('dialog').getByLabel('처리 상태').selectOption('ARCHIVED');
  await page.getByRole('dialog').getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('저장했습니다.').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('row', { name: new RegExp(name) })).toHaveCount(0);
  await page.getByLabel('상태 필터').selectOption('ALL');
  await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible();
  // CSV 내보내기 링크는 현재 필터를 따른다
  await expect(page.getByRole('link', { name: 'CSV' })).toHaveAttribute('href', /\/api\/v1\/cms\/inquiries\/export\?status=ALL/);
});

test('토큰 없는 직접 POST 는 거부된다 (봇 차단)', async ({ request }) => {
  const res = await request.post('/api/v1/public/inquiries', {
    data: { name: '봇', email: 'bot@example.com', message: '스팸 메시지입니다 스팸 메시지입니다', privacyConsent: true },
  });
  expect(res.status()).toBe(400);
});

test('robots.txt / sitemap.xml / 기본 OG 이미지', async ({ request }) => {
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Disallow: /admin');
  expect(robots).toContain('Disallow: /api/');
  expect(robots).toMatch(/Sitemap: https?:\/\/[^\s]+\/sitemap\.xml/);
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  const xml = await sitemap.text();
  expect(xml).toContain('<loc>');
  expect(xml).toContain('/contact</loc>');
  expect(xml).not.toContain('/admin');
  const og = await request.get('/opengraph-image');
  expect(og.status()).toBe(200);
  expect(og.headers()['content-type']).toContain('image/png');
});

test('홈: lang=ko, Organization·WebSite JSON-LD, 메타(canonical·OG·Twitter), 건너뛰기 링크', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  const types = blocks.flatMap((b) => [JSON.parse(b)].flat().map((x: { '@type': string }) => x['@type']));
  expect(types).toEqual(expect.arrayContaining(['Organization', 'WebSite']));
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /^https?:\/\/[^/]+\/?$/);
  await expect(page.locator('meta[property="og:image"]').first()).toHaveAttribute('content', /opengraph-image/);
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  // 키보드: 첫 Tab 은 본문 바로가기
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: '본문으로 바로가기' })).toBeFocused();
});

test('뉴스 게시 → 공개 상세(NewsArticle·Breadcrumb JSON-LD) 즉시 반영 → 게시 중단 → 404', async ({ page, request }) => {
  await loginAs(page);
  const slug = `phase10-${Date.now().toString(36)}`;
  // 게시 전 접근 → 404 (캐시에 404 가 남아도 게시 시 즉시 갱신되어야 함)
  expect((await request.get(`/news/${slug}`)).status()).toBe(404);
  const created = await apiAs(page, 'POST', '/cms/posts', { type: 'NEWS', title: '10단계 공개 사이트 정비', slug, excerpt: '속도·SEO·문의 흐름 개선', body: '본문입니다.' });
  expect(created.status).toBe(201);
  expect((await apiAs(page, 'POST', `/cms/posts/${created.body.id}/status`, { status: 'PUBLISHED' })).status).toBe(200);

  const res = await page.goto(`/news/${slug}`);
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: '10단계 공개 사이트 정비' })).toBeVisible();
  const blocks = (await page.locator('script[type="application/ld+json"]').allTextContents()).flatMap((b) => [JSON.parse(b)].flat());
  const article = blocks.find((b: { '@type': string }) => b['@type'] === 'NewsArticle');
  expect(article.headline).toBe('10단계 공개 사이트 정비');
  expect(blocks.some((b: { '@type': string }) => b['@type'] === 'BreadcrumbList')).toBe(true);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/news/${slug}$`));
  await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'article');
  expect(await (await request.get('/sitemap.xml')).text()).toContain(`/news/${slug}</loc>`);

  expect((await apiAs(page, 'POST', `/cms/posts/${created.body.id}/status`, { status: 'DRAFT' })).status).toBe(200);
  expect((await request.get(`/news/${slug}`)).status()).toBe(404);
  expect(await (await request.get('/sitemap.xml')).text()).not.toContain(`/news/${slug}</loc>`);
});
