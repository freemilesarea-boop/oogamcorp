import { expect, test, type Page } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 홈 리디자인(오트 톤): CMS 문구·브랜드·프로젝트·소식이 새 화면에 그대로 들어간다 (PC·모바일) */

const HOME = {
  hero: {
    eyebrow: 'OOGAM', title: '감각에 AI를 더하다.', body: '교육, 음악, 기술로 새로운 경험을 만듭니다.',
    lines: ['AI 교육', 'AI 음악', '콘텐츠 제작', '라이브 스트리밍'], ctaLabel: '더 알아보기', ctaHref: '/about',
  },
  intro: {
    label: '브랜드 스토리', heading: '감각을 깨우고,\n경험을 만들다.',
    body: "오감(OOGAM)은 사람이 세상을 경험하는 다섯 가지 감각에서 출발했습니다. 소리에서 시작한 AI 매장음악 '듣다'를 시작으로, 교육 · 음악 · 기술로 감각의 경험을 넓혀갑니다.",
    pillars: [
      { kicker: '배우다', title: 'AI 교육', body: 'SRR AI · AI 음원 수익화 강의' },
      { kicker: '만들다', title: 'AI 창작', body: 'BOORDA AI · 스튜디오 보다' },
      { kicker: '전하다', title: '콘텐츠 유통', body: '듣다 · 이음' },
      { kicker: '운영하다', title: 'AI 기술', body: '247Streams' },
    ],
  },
  businessSection: { label: '사업 영역', heading: 'What We Do', description: '분야마다 실제로 하는 일과, 그 일을 하는 브랜드.' },
  brandsSection: { label: '브랜드', heading: 'Our Brands' },
  featuredSection: { label: '성과', heading: 'Selected Work', description: '분야별로 실제로 만들어 낸 결과예요.' },
  newsSection: { label: '소식', heading: 'Latest', description: '오감과 브랜드가 소개된 기사.' },
  cta: { label: '파트너십', heading: '함께 만들 파트너를\n찾습니다.', buttonLabel: '파트너십 문의', href: '/contact', tags: ['교육 문의', '매장음악 도입', '라이브 송출', '기술 협업'] },
};

const BRANDS = [
  { slug: 'deutda', name: '듣다 · DEUDDA', category: 'AI Music Media', tagline: '저작권료·공연권료까지 월 구독료에 포함된 AI 매장음악', tags: ['매장음악', '안내방송', '브랜드 플레이어'] },
  { slug: 'studio-boda', name: '스튜디오 보다', category: 'AI 콘텐츠 제작', tagline: 'AI가 빠르게 초안을 만들고, 디렉터가 톤을 완성하는 콘텐츠 제작 스튜디오', tags: ['상세페이지', '광고 배너', 'SNS 콘텐츠'] },
  { slug: 'srr-ai', name: 'SRR AI', category: 'AI Education', tagline: '보고, 따라 하고, 바로 써 보는 AI 실전 교육', tags: ['온라인 강의', '실습 과제'] },
  { slug: '247streams', name: '247Streams', category: 'AI Technology', tagline: '사람 없이 24시간 돌아가는 라이브 자동 송출', tags: ['라이브 스트리밍', '자동 송출'] },
  { slug: 'boorda-ai', name: 'BOORDA AI', category: 'AI Music Media', tagline: '장르와 분위기만 적으면 만들어지는 AI 음악', tags: ['AI 작곡', '버전 비교'] },
  { slug: 'e2um', name: '이음 · E2UM', category: 'MCN', tagline: '기획·제작·수익화를 함께하는 MCN', tags: ['MCN', '크리에이터'] },
];

async function publishHome(page: Page, content: unknown) {
  expect((await apiAs(page, 'PUT', '/cms/pages/home', { content })).status).toBe(200);
  expect((await apiAs(page, 'POST', '/cms/pages/home/publish')).status).toBe(200);
}

test('홈 리디자인: 디자인 문구·브랜드 화면·카드가 표시되고, 모바일에서 가로 스크롤이 없다', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await loginAs(page);
  const before = (await apiAs(page, 'GET', '/cms/pages/home')).body.content;
  const created: { kind: string; id: string }[] = [];
  const tag = Date.now().toString(36);
  try {
    const brandIds: Record<string, string> = {};
    for (const b of BRANDS) {
      const r = await apiAs(page, 'POST', '/cms/brands', { ...b, slug: `${b.slug}-${tag}`.slice(0, 60) });
      expect(r.status).toBe(201);
      // 장식 화면은 주소 이름으로 고르므로, 같은 이름의 브랜드가 없을 때만 원래 주소로 바꾼다
      await apiAs(page, 'PATCH', `/cms/brands/${r.body.id}`, { slug: b.slug });
      expect((await apiAs(page, 'POST', `/cms/brands/${r.body.id}/status`, { status: 'PUBLISHED', acknowledgeRelationship: true })).status).toBe(200);
      created.push({ kind: 'brands', id: r.body.id });
      brandIds[b.slug] = r.body.id;
    }
    const works = [
      { title: 'AI 음원 수익화 강의, 8기까지 이어졌어요', summary: '유통 정책부터 AI로 노래 만들기, 플레이리스트 채널, 발매와 수익까지. 실습 중심 커리큘럼으로 끝까지 따라가는 강의예요.', brandId: brandIds['srr-ai'], stats: [{ value: '1,000명+', label: '누적 수강생' }, { value: '8기', label: '운영 기수' }, { value: '4단계', label: '정책부터 수익까지' }] },
      { title: '듣다 × 프랜차이즈 브랜드 플레이어', summary: '본사 브랜드 코드 하나로 전 매장에 같은 플레이리스트를 송출해요.', brandId: brandIds.deutda },
      { title: '스튜디오 보다 콘텐츠 제작', summary: 'AI 초안과 디렉터 검수로 상세페이지·배너·SNS를 만들어요.', brandId: brandIds['studio-boda'], stats: [{ value: '24시간', label: '첫 시안까지' }] },
      { title: '247Streams 24시간 라이브 채널', summary: '편성부터 송출까지 사람 없이 돌아가는 채널을 운영해요.', brandId: brandIds['247streams'] },
    ];
    for (const w of works) {
      const r = await apiAs(page, 'POST', '/cms/portfolio', { ...w, slug: `w-${tag}-${created.length}`, featured: true, sortOrder: works.indexOf(w) });
      expect(r.status).toBe(201);
      expect((await apiAs(page, 'POST', `/cms/portfolio/${r.body.id}/status`, { status: 'PUBLISHED' })).status).toBe(200);
      created.push({ kind: 'portfolio', id: r.body.id });
    }
    const news = [
      { title: 'AI 매장음악 구독서비스 듣다, 아티스트 250명 돌파', excerpt: '약 3,400곡의 AI 음원과 프랜차이즈 브랜드 계약으로 B2B 시장을 넓히고 있어요.', metadata: { source: '중앙일보' } },
      { title: 'AI 매장음악 서비스 듣다, 안드로이드 모바일 앱 정식 출시', excerpt: '스마트폰과 태블릿으로 매장별 장르와 시간대별 플레이리스트를 관리해요.' },
      { title: 'AI 매장음악 서비스 듣다, 모바일 앱 베타 서비스 시작', excerpt: '매장 전용 음악 서비스를 모바일로 넓혔어요.' },
    ];
    for (const n of news) {
      const r = await apiAs(page, 'POST', '/cms/posts', { type: 'NEWS', ...n, slug: `n-${tag}-${created.length}`, body: n.excerpt });
      expect(r.status).toBe(201);
      expect((await apiAs(page, 'POST', `/cms/posts/${r.body.id}/status`, { status: 'PUBLISHED' })).status).toBe(200);
      created.push({ kind: 'posts', id: r.body.id });
    }
    await publishHome(page, { ...before, ...HOME });

    // PC
    const desk = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pub = await desk.newPage();
    await pub.goto(new URL('/', page.url()).toString());
    await expect(pub.getByRole('heading', { level: 1 })).toHaveCount(1);
    await expect(pub.getByRole('heading', { level: 1, name: '감각에 AI를 더하다.' })).toBeVisible();
    await expect(pub.getByText('교육, 음악, 기술로 새로운 경험을 만듭니다.')).toBeVisible();
    const showcase = pub.getByTestId('hero-showcase');
    await expect(showcase).toBeVisible();
    await expect(showcase).toHaveAttribute('aria-hidden', 'true');
    await expect(pub.getByTestId('home-pillars').getByText('콘텐츠 유통')).toBeVisible();
    await expect(pub.getByRole('heading', { level: 2, name: 'What We Do' })).toBeVisible();
    await expect(pub.getByRole('heading', { level: 2, name: 'Our Brands' })).toBeVisible();
    await expect(pub.getByRole('heading', { level: 3, name: 'SRR AI' })).toBeVisible();
    await expect(pub.getByRole('heading', { level: 3, name: 'AI 음원 수익화 강의, 8기까지 이어졌어요' })).toBeVisible();
    await expect(pub.getByRole('heading', { level: 3, name: 'AI 매장음악 구독서비스 듣다, 아티스트 250명 돌파' })).toBeVisible();
    await expect(pub.getByText('매장음악 도입')).toBeVisible();
    // 시안 내용: 브랜드 태그 칩, 성과 숫자, 기사 출처
    await expect(pub.getByRole('heading', { level: 3, name: '이음 · E2UM' })).toBeVisible();
    await expect(pub.getByText('브랜드 플레이어', { exact: true }).first()).toBeVisible();
    await expect(pub.getByText('1,000명+', { exact: true }).first()).toBeVisible();
    await expect(pub.getByText('첫 시안까지')).toBeVisible();
    await expect(pub.getByText('중앙일보')).toBeVisible();
    await expect(pub.getByText('기사 보기').first()).toBeVisible();
    await expect(showcase.locator('li', { hasText: 'AI 교육' })).toHaveCount(1);
    // 브랜드 화면이 차례로 바뀐다
    const firstActive = await showcase.locator('li.text-white').textContent();
    await pub.waitForTimeout(4600);
    expect(await showcase.locator('li.text-white').textContent()).not.toBe(firstActive);
    await pub.waitForTimeout(600);
    await pub.screenshot({ path: 'test-results/home-redesign-hero.png' });
    // 화면 밖 애니메이션(fade-up)이 끝나도록 천천히 내려가며 전체 캡처
    for (let y = 0; y < 8000; y += 700) { await pub.evaluate((v) => window.scrollTo(0, v), y); await pub.waitForTimeout(120); }
    await pub.evaluate(() => window.scrollTo(0, 0));
    await pub.waitForTimeout(500);
    await pub.screenshot({ path: 'test-results/home-redesign-full.png', fullPage: true });
    await desk.close();

    // 모바일
    const mob = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const m = await mob.newPage();
    await m.goto(new URL('/', page.url()).toString());
    await expect(m.getByRole('heading', { level: 1, name: '감각에 AI를 더하다.' })).toBeVisible();
    await expect(m.getByTestId('hero-showcase')).toBeHidden();
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    for (let y = 0; y < 12000; y += 700) { await m.evaluate((v) => window.scrollTo(0, v), y); await m.waitForTimeout(80); }
    await m.evaluate(() => window.scrollTo(0, 0));
    await m.waitForTimeout(400);
    await m.screenshot({ path: 'test-results/home-redesign-mobile.png', fullPage: true });
    await mob.close();
  } finally {
    // 정리: 다른 테스트가 쓰는 원래 홈 문구로 되돌리고, 만든 항목 삭제
    await publishHome(page, before);
    for (const c of created.reverse()) {
      await apiAs(page, 'POST', `/cms/${c.kind}/${c.id}/status`, { status: 'DRAFT' });
      await apiAs(page, 'DELETE', `/cms/${c.kind}/${c.id}`);
    }
  }
});
