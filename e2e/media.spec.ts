import { expect, test, type Page } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 1×1 PNG */
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PDF_B64 = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n').toString('base64');

/** 편집기에 파일 끌어다 놓기 (DataTransfer 를 페이지 안에서 만들어 drop 이벤트 전달) */
async function dropFiles(page: Page, files: { name: string; type: string; b64: string }[]) {
  const dt = await page.evaluateHandle((list) => {
    const d = new DataTransfer();
    for (const f of list) d.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
    return d;
  }, files);
  const target = page.locator('.ProseMirror').first();
  const box = (await target.boundingBox())!;
  // ProseMirror 는 drop 좌표가 편집기 안이어야 처리한다
  await target.dispatchEvent('drop', { dataTransfer: dt, clientX: box.x + 20, clientY: box.y + 10 });
}

test('미디어: PDF·이미지를 끌어다 놓으면 블록이 생기고, 내려받기·파일 모아보기가 된다', async ({ page }) => {
  await loginAs(page);
  const created = await apiAs(page, 'POST', '/documents', { title: 'E2E 미디어 문서' });
  expect(created.status).toBe(201);
  await page.goto(`/admin/docs/${created.body.id}`);
  const editor = page.locator('.ProseMirror').first();
  await expect(editor).toBeVisible();
  await editor.click();

  await dropFiles(page, [
    { name: '견적서 2026.pdf', type: 'application/pdf', b64: PDF_B64 },
    { name: '현장 사진.png', type: 'image/png', b64: PNG_B64 },
  ]);

  // 업로드가 끝나면 블록이 생긴다 (업로드 중 자리 표시는 사라짐)
  const pdfBlock = editor.locator('[data-type="pdf-block"]');
  await expect(pdfBlock).toContainText('견적서 2026.pdf', { timeout: 20_000 });
  const img = editor.locator('[data-type="image-block"] img');
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBe(1);
  await expect(page.locator('[data-upload-placeholder]')).toHaveCount(0);

  // 다운로드: 한글 파일 이름 유지
  const [download] = await Promise.all([
    page.waitForEvent('download', (d) => d.url().includes('disposition=attachment')),
    pdfBlock.getByRole('link', { name: '견적서 2026.pdf 다운로드' }).click(),
  ]);
  // 헤드리스 Chromium 은 suggestedFilename 을 'download' 로 돌려주는 경우가 있어 응답 헤더로 확인한다
  const head = await page.request.get(`${download.url()}&nocount=1`);
  expect(head.status()).toBe(200);
  expect(head.headers()['content-disposition']).toContain(
    `filename*=UTF-8''${encodeURIComponent('견적서 2026.pdf')}`,
  );
  expect(head.headers()['content-disposition']).toMatch(/^attachment;/);

  // 저장 후 새로고침해도 블록 유지
  await expect(page.getByText(/저장됨/)).toBeVisible({ timeout: 15_000 });
  await page.reload();
  await expect(page.locator('.ProseMirror [data-type="pdf-block"]')).toContainText('견적서 2026.pdf');
  await expect(page.locator('.ProseMirror [data-type="image-block"] img')).toBeVisible();

  // 이미지 여러 장 → 갤러리 블록
  await page.locator('.ProseMirror').first().click();
  await dropFiles(page, [
    { name: 'a.png', type: 'image/png', b64: PNG_B64 },
    { name: 'b.png', type: 'image/png', b64: PNG_B64 },
  ]);
  await expect(page.locator('.ProseMirror [data-type="image-gallery"] img')).toHaveCount(2, { timeout: 20_000 });

  // 파일 모아보기 (이 문서 트리)
  await page.goto(`/admin/docs?view=files&pageId=${created.body.id}`);
  await expect(page.getByTestId('library-file')).toHaveCount(4);
  await page.getByRole('tab', { name: 'PDF' }).click();
  await expect(page.getByTestId('library-file')).toHaveCount(1);
  await expect(page.getByTestId('library-file')).toContainText('견적서 2026.pdf');
  await expect(page.getByTestId('library-file')).toContainText('다운로드 1회');
});
