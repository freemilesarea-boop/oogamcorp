import { expect, test, type Page } from '@playwright/test';
import { loginAs } from './helpers';

/** 본문 위치·정렬·그림: 사업 영역 본문에 그림(오른쪽) 넣기, 일부 가운데 정렬, 본문 왼쪽부터 → 게시 → /business 반영 → 되돌리기 */

async function png(page: Page) {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 800; c.height = 600;
    const g = c.getContext('2d')!;
    g.fillStyle = '#2a4'; g.fillRect(0, 0, 800, 600);
    g.fillStyle = '#fff'; g.font = 'bold 80px sans-serif'; g.fillText('BODY', 220, 320);
    return c.toDataURL('image/png').split(',')[1];
  });
  return { name: 'body.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') };
}

async function saveAndPublish(page: Page) {
  await page.getByRole('button', { name: '초안 저장' }).click();
  await expect(page.getByText('초안을 저장했습니다.').last()).toBeVisible();
  await page.getByRole('button', { name: '게시', exact: true }).click();
  await expect(page.getByText('게시했습니다.').last()).toBeVisible();
}

test('사업 영역 본문: 그림 넣기·부분 정렬·본문 위치', async ({ page, browser }) => {
  await loginAs(page);
  await page.goto('/admin/cms/pages?key=business');
  const body = page.locator('textarea#pf-body');
  await expect(body).toBeVisible();
  const original = await body.inputValue();

  const text = '개인과 기업을 대상으로 AI 활용 교육을 진행합니다.\n\n세 가지 사업 영역은 유기적으로 연결됩니다.';
  await body.fill(text);
  // 둘째 문단에 커서 → 가운데 정렬
  await body.evaluate((el: HTMLTextAreaElement, at) => { el.focus(); el.setSelectionRange(at, at); }, text.indexOf('세 가지') + 2);
  await page.getByRole('button', { name: '선택한 글 가운데 정렬' }).click();
  await expect(body).toHaveValue(/::: 가운데\n세 가지 사업 영역은 유기적으로 연결됩니다\.\n:::/);

  // 맨 앞에 그림(오른쪽) 넣기
  await body.evaluate((el: HTMLTextAreaElement) => { el.focus(); el.setSelectionRange(0, 0); });
  await page.getByLabel('넣을 그림 위치').first().selectOption('오른쪽');
  await page.getByLabel('본문에 넣을 그림 파일').first().setInputFiles(await png(page));
  await expect(body).toHaveValue(/^!\[[^\]]*\]\(https?:\/\/[^)]+\) \{오른쪽\}\n\n개인과/, { timeout: 30_000 });

  await page.getByLabel('본문 위치').selectOption('left');
  await page.getByLabel('본문 글 정렬').selectOption('justify');
  await saveAndPublish(page);

  const anon = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const pub = await anon.newPage();
  await pub.goto(new URL('/business', page.url()).toString());
  const fig = pub.locator('figure[data-md-image="right"]');
  await expect(fig).toBeVisible();
  await expect(fig.locator('img')).toBeVisible();
  await expect(pub.locator('[data-md-align="center"]')).toContainText('세 가지 사업 영역은');
  const md = fig.locator('xpath=..');
  await expect(md).toHaveClass(/text-justify/);
  // 본문 왼쪽부터: 본문 시작 x 가 페이지 제목과 같은 줄
  const h1 = await pub.locator('h1').first().boundingBox();
  const mdBox = await md.boundingBox();
  expect(Math.abs((mdBox?.x ?? 0) - (h1?.x ?? 999))).toBeLessThan(6);
  // 오른쪽 그림: 본문 오른쪽 절반
  const figBox = await fig.boundingBox();
  expect((figBox?.x ?? 0)).toBeGreaterThan((mdBox?.x ?? 0) + (mdBox?.width ?? 0) / 3);
  await pub.waitForTimeout(1500);
  await fig.scrollIntoViewIfNeeded();
  await pub.screenshot({ path: 'test-results/body-image-right.png' });

  // 되돌리기
  await body.fill(original);
  await page.getByLabel('본문 위치').selectOption('default');
  await page.getByLabel('본문 글 정렬').selectOption('left');
  await saveAndPublish(page);
  await pub.reload();
  await expect(pub.locator('figure[data-md-image]')).toHaveCount(0);
  await anon.close();
});
