import { expect, test, type Page } from '@playwright/test';
import { loginAs } from './helpers';

/** 홈: "직접 만든 화면(HTML)" 블록 — HTML 파일 첨부 → 미리보기 → 게시 → 공개 홈에서 그대로 실행(격리 프레임) */

const HTML = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>움직이는 배너</title>
<style>
  body{margin:0;font-family:sans-serif;background:linear-gradient(120deg,#111,#334);color:#fff}
  .hero{height:420px;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:16px}
  .dot{width:40px;height:40px;border-radius:50%;background:#7cf;animation:move 1.2s ease-in-out infinite alternate}
  @keyframes move{from{transform:translateX(-120px)}to{transform:translateX(120px)}}
</style></head>
<body><div class="hero"><h1 id="t">준비 중</h1><div class="dot"></div><p id="sec"></p>
<a id="go" href="/contact" target="_top">문의하러 가기</a></div>
<script>
  document.getElementById('t').textContent = 'OOGAM 움직이는 화면';
  var checks = [];
  try { checks.push('cookie:' + document.cookie.length); } catch (e) { checks.push('cookie:blocked'); }
  try { checks.push('parent:' + (parent.document ? 'open' : '')); } catch (e) { checks.push('parent:blocked'); }
  checks.push('origin:' + self.origin);
  document.getElementById('sec').textContent = checks.join(' ');
</script></body></html>`;

async function saveAndPublish(page: Page) {
  await page.getByRole('button', { name: '초안 저장' }).click();
  await expect(page.getByText('초안을 저장했습니다.').last()).toBeVisible();
  await page.getByRole('button', { name: '게시', exact: true }).click();
  await expect(page.getByText('게시했습니다.').last()).toBeVisible();
}

test('홈: HTML 파일을 첨부하면 공개 홈에 그대로(움직이며) 표시되고, 사이트와는 격리된다', async ({ page, browser }) => {
  await loginAs(page);
  await page.goto('/admin/cms/pages?key=home');
  const builder = page.getByTestId('page-builder');
  await builder.getByRole('button', { name: '블록 추가' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^직접 만든 화면/ }).click();
  const block = builder.getByTestId('builder-block');
  await expect(block).toHaveCount(1);

  // 잘못된 파일은 거부
  await block.getByLabel('HTML 파일 첨부').setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
  await expect(block.getByRole('alert')).toContainText('HTML 파일(.html, .htm)만');

  // HTML 파일 첨부
  await block.getByLabel('HTML 파일 첨부').setInputFiles({ name: 'banner.html', mimeType: 'text/html', buffer: Buffer.from(HTML) });
  await expect(block.getByTestId('html-file-info')).toContainText('banner.html');
  await expect(block.getByRole('alert')).toHaveCount(0);
  await block.getByLabel('높이', { exact: true }).selectOption('fixed');
  await block.getByLabel('높이 (PC, px)').fill('420');

  // Hero 바로 다음으로
  const up = block.getByRole('button', { name: '직접 만든 화면 (HTML) 블록 위로' });
  for (let i = 0; i < 6; i++) await up.click();

  // 편집 화면 미리보기에서도 실행된다
  const previewFrame = page.getByTestId('draft-preview').frameLocator('iframe[data-html-block]');
  await expect(previewFrame.locator('#t')).toHaveText('OOGAM 움직이는 화면', { timeout: 15_000 });

  // 코드 직접 수정 → 미리보기 반영
  await block.getByRole('button', { name: '코드 직접 수정' }).click();
  const code = block.getByLabel('HTML 코드');
  await code.fill((await code.inputValue()).replace("'OOGAM 움직이는 화면'", "'OOGAM 움직이는 화면!'"));
  await expect(previewFrame.locator('#t')).toHaveText('OOGAM 움직이는 화면!', { timeout: 15_000 });

  await saveAndPublish(page);

  const anon = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pub = await anon.newPage();
  await pub.goto(new URL('/', page.url()).toString());
  const section = pub.locator('section[data-block-type="html"]');
  await expect(section).toBeVisible();
  const iframe = section.locator('iframe[data-html-block]');
  await expect(iframe).toHaveAttribute('sandbox', /allow-scripts/);
  expect(await iframe.getAttribute('sandbox')).not.toContain('allow-same-origin');
  await expect(iframe).toHaveCSS('height', '420px');
  const frame = section.frameLocator('iframe[data-html-block]');
  await expect(frame.locator('#t')).toHaveText('OOGAM 움직이는 화면!', { timeout: 15_000 });
  // 애니메이션이 실제로 돈다 (화면 밖 프레임은 브라우저가 렌더링을 멈추므로 보이게 스크롤)
  await section.scrollIntoViewIfNeeded();
  const dot = frame.locator('.dot');
  const x1 = await dot.evaluate((el) => getComputedStyle(el).transform);
  await pub.waitForTimeout(400);
  const x2 = await dot.evaluate((el) => getComputedStyle(el).transform);
  expect(x1).not.toBe(x2);
  // 격리: 사이트 쿠키·부모 화면 접근 불가, 고유 출처
  await expect(frame.locator('#sec')).toHaveText('cookie:blocked parent:blocked origin:null');
  // Hero 바로 다음
  const types = await pub.locator('main > section').evaluateAll((els) => els.slice(0, 2).map((e) => e.getAttribute('data-block-type') ?? e.getAttribute('aria-label')));
  expect(types).toEqual(['소개', 'html']);
  await section.scrollIntoViewIfNeeded();
  await pub.waitForTimeout(500);
  await pub.screenshot({ path: 'test-results/cms-html-block-home.png' });
  // target=_top 링크는 사이트 페이지로 이동
  await frame.locator('#go').click();
  await expect(pub).toHaveURL(/\/contact$/);

  // 프레임 주소를 직접 열어도 격리(sandbox) 헤더가 붙는다
  const res = await pub.request.get(new URL('/api/html-frame', page.url()).toString());
  expect(res.headers()['content-security-policy']).toMatch(/^sandbox allow-scripts/);
  await anon.close();

  await page.screenshot({ path: 'test-results/cms-html-block-editor.png', fullPage: false });

  // 정리: 블록 삭제 후 게시
  page.once('dialog', (d) => void d.accept());
  await block.getByRole('button', { name: '직접 만든 화면 (HTML) 블록 삭제' }).click();
  await saveAndPublish(page);
});

test('홈: 약 6MB 큰 HTML 파일도 첨부·게시되고 공개 홈에서 그대로 실행된다', async ({ page, browser }) => {
  test.setTimeout(120_000);
  // 5,947,005바이트 수준의 실제 제작 파일과 비슷한 크기 (한글 채움)
  const filler = '오감'.repeat(990_000);
  const BIG = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>큰 화면</title></head>
<body style="margin:0;background:#123;color:#fff"><h1 id="t">로딩</h1><div id="fill" style="display:none">${filler}</div>
<script>document.getElementById('t').textContent = '큰 화면 ' + document.getElementById('fill').textContent.length;</script></body></html>`;
  const buf = Buffer.from(BIG);
  expect(buf.length).toBeGreaterThan(5_900_000);

  await loginAs(page);
  await page.goto('/admin/cms/pages?key=home');
  const builder = page.getByTestId('page-builder');
  await builder.getByRole('button', { name: '블록 추가' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^직접 만든 화면/ }).click();
  const block = builder.getByTestId('builder-block');
  await expect(block).toHaveCount(1);

  // 10,000,000바이트 초과는 거부
  await block.getByLabel('HTML 파일 첨부').setInputFiles({ name: 'huge.html', mimeType: 'text/html', buffer: Buffer.alloc(10_000_001, 'a') });
  await expect(block.getByRole('alert')).toContainText('10,000,000바이트');

  await block.getByLabel('HTML 파일 첨부').setInputFiles({ name: 'big.html', mimeType: 'text/html', buffer: buf });
  await expect(block.getByTestId('html-file-info')).toContainText('big.html', { timeout: 30_000 });
  await expect(block.getByTestId('html-file-info')).toContainText(`${(buf.length / 1_000_000).toFixed(1)}MB`);
  await expect(block.getByRole('alert')).toHaveCount(0);
  await expect(block.getByRole('button', { name: '코드 직접 수정' })).toHaveCount(0);

  const expected = `큰 화면 ${'오감'.length * 990_000}`;
  const previewFrame = page.getByTestId('draft-preview').frameLocator('iframe[data-html-block]');
  await expect(previewFrame.locator('#t')).toHaveText(expected, { timeout: 30_000 });
  await page.screenshot({ path: 'test-results/cms-html-big-editor.png' });

  await saveAndPublish(page);

  const anon = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pub = await anon.newPage();
  await pub.goto(new URL('/', page.url()).toString());
  const section = pub.locator('section[data-block-type="html"]');
  await section.scrollIntoViewIfNeeded();
  await expect(section.frameLocator('iframe[data-html-block]').locator('#t')).toHaveText(expected, { timeout: 30_000 });
  await anon.close();

  // 정리
  page.once('dialog', (d) => void d.accept());
  await block.getByRole('button', { name: '직접 만든 화면 (HTML) 블록 삭제' }).click();
  await saveAndPublish(page);
});
