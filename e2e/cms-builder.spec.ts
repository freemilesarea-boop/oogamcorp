import { expect, test, type Page } from '@playwright/test';
import { loginAs } from './helpers';

/** 14단계: 페이지 빌더 — 회사 소개에 갤러리 블록(사진 3장) 추가·순서 변경·열 수·게시 → 공개 /about 반영 → 삭제 */

async function pngs(page: Page, labels: string[]) {
  const list = await page.evaluate((labels) => labels.map((label, i) => {
    const c = document.createElement('canvas');
    c.width = 640; c.height = 480;
    const g = c.getContext('2d')!;
    g.fillStyle = ['#111', '#2a4', '#24a'][i % 3]; g.fillRect(0, 0, 640, 480);
    g.fillStyle = '#fff'; g.font = 'bold 72px sans-serif'; g.fillText(label, 60, 260);
    return c.toDataURL('image/png').split(',')[1];
  }), labels);
  return list.map((b64, i) => ({ name: `photo-${i + 1}.png`, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') }));
}

async function saveAndPublish(page: Page) {
  await page.getByRole('button', { name: '초안 저장' }).click();
  await expect(page.getByText('초안을 저장했습니다.').last()).toBeVisible();
  await page.getByRole('button', { name: '게시', exact: true }).click();
  await expect(page.getByText('게시했습니다.').last()).toBeVisible();
}

async function publicGalleryAlts(page: Page) {
  const gallery = page.locator('section[data-block-type="gallery"]');
  await expect(gallery).toBeVisible();
  return gallery.locator('img').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('alt')));
}

test('회사 소개: 갤러리 블록 추가 → 사진 3장·순서·열 수 → 게시 → /about 반영 → 사진·블록 삭제', async ({ page, browser }) => {
  await loginAs(page);
  await page.goto('/admin/cms/pages?key=about');
  const builder = page.getByTestId('page-builder');
  await expect(builder).toBeVisible();
  await expect(builder.getByTestId('part-intro')).toBeVisible();

  // 블록 추가 → 갤러리
  await builder.getByRole('button', { name: '블록 추가' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^갤러리/ }).click();
  const block = builder.getByTestId('builder-block').filter({ has: page.getByText('갤러리', { exact: true }) });
  await expect(block).toHaveCount(1);

  // 위치: 본문 다음
  await block.getByLabel('위치').selectOption('body');
  await block.getByText('제목·소개 문구').click();
  await block.getByLabel('제목 (선택)').fill('[E2E] 우리의 공간');

  // 사진 3장 한 번에 업로드
  await block.locator('input[type=file][multiple]').setInputFiles(await pngs(page, ['ONE', 'TWO', 'THREE']));
  await expect(block.getByTestId('gallery-item')).toHaveCount(3, { timeout: 30_000 });
  await block.getByLabel('1번 사진 설명 (대체 텍스트)').fill('첫째 사진');
  await block.getByLabel('2번 사진 설명 (대체 텍스트)').fill('둘째 사진');
  await block.getByLabel('3번 사진 설명 (대체 텍스트)').fill('셋째 사진');
  await block.getByLabel('2번 사진 캡션').fill('회의실');
  // 순서: 3번을 앞으로 → 첫째, 셋째, 둘째
  await block.getByRole('button', { name: '3번 사진 앞으로' }).click();
  await expect(block.getByLabel('2번 사진 설명 (대체 텍스트)')).toHaveValue('셋째 사진');
  // 열 수 2
  await block.getByLabel('열 수 (PC)').selectOption('2');

  // 미리보기(편집 화면)에도 반영
  await expect(page.locator('[aria-hidden] section[data-block-type="gallery"] img')).toHaveCount(3);

  await saveAndPublish(page);

  const anon = await browser.newContext();
  const pub = await anon.newPage();
  await pub.goto(new URL('/about', page.url()).toString());
  await expect(pub.getByRole('heading', { name: '[E2E] 우리의 공간' })).toBeVisible();
  expect(await publicGalleryAlts(pub)).toEqual(['첫째 사진', '셋째 사진', '둘째 사진']);
  await expect(pub.locator('section[data-block-type="gallery"] ul').first()).toHaveClass(/md:grid-cols-2/);
  await expect(pub.getByText('회의실')).toBeVisible();
  // 본문 다음(핵심 가치 앞) 위치
  const order = await pub.locator('main section').evaluateAll((els) => els.map((e) => e.getAttribute('data-block-type') ?? 'part'));
  expect(order.indexOf('gallery')).toBeGreaterThan(0);
  // 크게 보기
  await pub.getByRole('button', { name: '셋째 사진 크게 보기' }).click();
  await expect(pub.getByRole('dialog', { name: '이미지 크게 보기' })).toBeVisible();
  await pub.keyboard.press('Escape');
  await expect(pub.getByRole('dialog', { name: '이미지 크게 보기' })).toHaveCount(0);

  // 사진 하나 삭제 (셋째)
  page.once('dialog', (d) => void d.accept());
  await block.getByRole('button', { name: '2번 사진 삭제' }).click();
  await expect(block.getByTestId('gallery-item')).toHaveCount(2);
  await saveAndPublish(page);
  await pub.reload();
  expect(await publicGalleryAlts(pub)).toEqual(['첫째 사진', '둘째 사진']);

  // 블록 삭제
  page.once('dialog', (d) => void d.accept());
  await block.getByRole('button', { name: '갤러리 블록 삭제' }).click();
  await expect(builder.getByTestId('builder-block')).toHaveCount(0);
  await saveAndPublish(page);
  await pub.reload();
  await expect(pub.locator('section[data-block-type="gallery"]')).toHaveCount(0);
  await anon.close();
});

test('홈: 블록을 기본 섹션 사이에 배치', async ({ page, browser }) => {
  await loginAs(page);
  await page.goto('/admin/cms/pages?key=home');
  const builder = page.getByTestId('page-builder');
  await builder.getByRole('button', { name: '블록 추가' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^숫자·통계/ }).click();
  const block = builder.getByTestId('builder-block');
  await block.getByLabel('숫자', { exact: true }).first().fill('120+');
  await block.getByLabel('이름', { exact: true }).first().fill('[E2E] 프로젝트');
  // 맨 아래 → 위로 여러 번 (Hero 바로 다음까지)
  const up = block.getByRole('button', { name: '숫자·통계 블록 위로' });
  for (let i = 0; i < 6; i++) await up.click();
  const rows = await builder.locator('ol > li').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(rows.slice(0, 2)).toEqual(['part-hero', 'builder-block']);
  await saveAndPublish(page);

  const anon = await browser.newContext();
  const pub = await anon.newPage();
  await pub.goto(new URL('/', page.url()).toString());
  const stats = pub.locator('section[data-block-type="stats"]');
  await expect(stats.getByText('[E2E] 프로젝트')).toBeVisible();
  // Hero(첫 section) 바로 다음
  const types = await pub.locator('main > section').evaluateAll((els) => els.slice(0, 2).map((e) => e.getAttribute('data-block-type') ?? e.getAttribute('aria-label')));
  expect(types).toEqual(['소개', 'stats']);
  await anon.close();

  // 정리: 블록 삭제 후 게시
  page.once('dialog', (d) => void d.accept());
  await block.getByRole('button', { name: '숫자·통계 블록 삭제' }).click();
  await saveAndPublish(page);
});
