import { expect, test, type Page } from '@playwright/test';
import { apiAs, loginAs } from './helpers';

/** 13단계 편집기 고도화: 슬래시 삽입(단·코드·수식), 블록 드래그, 버블 메뉴 색상, 마크다운 붙여넣기 */

async function openNewDoc(page: Page, title: string) {
  await loginAs(page);
  const created = await apiAs(page, 'POST', '/documents', { title });
  expect(created.status).toBe(201);
  await page.goto(`/admin/docs/${created.body.id}`);
  const editor = page.locator('.ProseMirror').first();
  await expect(editor).toBeVisible();
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await editor.click();
  return { editor, id: created.body.id as string };
}

async function slash(page: Page, query: string) {
  await page.keyboard.type(`/${query}`);
  const menu = page.getByRole('listbox', { name: '블록 선택' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
}

test('슬래시로 코드 블록(언어)·수식·2단 삽입, 새로고침 후에도 유지', async ({ page }) => {
  const { editor } = await openNewDoc(page, 'E2E 고급 블록');

  await slash(page, 'code');
  const code = editor.locator('.doc-code-block');
  await expect(code).toHaveCount(1);
  await page.keyboard.type('def hello():\n    return 1');
  // 코드 끝에서 Enter 세 번 → 코드 블록 밖 새 문단
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(editor.locator(':scope > p')).toHaveCount(1);
  await code.locator('select.doc-code-lang').selectOption('python');
  await expect(code.locator('.hljs-keyword').first()).toBeVisible();
  await editor.locator(':scope > p').last().click();

  await slash(page, '수식');
  const input = editor.locator('[data-type="math-block"] textarea.math-input');
  await expect(input).toBeVisible();
  await input.fill('E = mc^2');
  await input.press('Control+Enter');
  await expect(editor.locator('[data-type="math-block"] .katex')).toBeVisible();

  // 수식 확정 후 커서는 아래 새 문단 → 2단
  await slash(page, '2단');
  const columns = editor.locator('[data-type="columns"]');
  await expect(columns).toHaveCount(1);
  await expect(columns.locator('[data-type="column"]')).toHaveCount(2);
  await page.keyboard.type('왼쪽 열 내용');
  await expect(columns.locator('[data-type="column"]').first()).toContainText('왼쪽 열 내용');

  await expect(page.getByText(/저장됨/)).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await page.reload();
  const after = page.locator('.ProseMirror').first();
  await expect(after.locator('[data-type="columns"] [data-type="column"]')).toHaveCount(2);
  await expect(after.locator('[data-type="column"]').first()).toContainText('왼쪽 열 내용');
  await expect(after.locator('.doc-code-block select.doc-code-lang')).toHaveValue('python');
  await expect(after.locator('[data-type="math-block"] .katex')).toBeVisible();
});

test('블록 핸들로 끌어서 순서 바꾸기 + 블록 메뉴 복제', async ({ page }) => {
  const { editor } = await openNewDoc(page, 'E2E 블록 이동');
  await page.keyboard.type('첫째 블록');
  await page.keyboard.press('Enter');
  await page.keyboard.type('둘째 블록');
  await page.keyboard.press('Enter');
  await page.keyboard.type('셋째 블록');
  const paras = editor.locator(':scope > p');
  await expect(paras).toHaveCount(3);

  // 셋째 블록 위에 마우스를 올리면 핸들 표시 → 첫째 블록 위로 끌기
  await paras.nth(2).hover();
  const handle = page.getByTestId('block-handle');
  await expect(handle).toBeVisible();
  await handle.dragTo(paras.nth(0), { targetPosition: { x: 10, y: 2 } });
  await expect(paras.nth(0)).toHaveText('셋째 블록');
  await expect(paras).toHaveCount(3);

  // 핸들 클릭 → 블록 메뉴 → 복제
  await paras.nth(1).hover();
  await expect(handle).toBeVisible();
  await handle.click();
  const menu = page.getByTestId('block-menu');
  await expect(menu).toBeVisible();
  await menu.getByTestId('block-menu-duplicate').click();
  await expect(paras).toHaveCount(4);
  await expect(paras.nth(2)).toHaveText(await paras.nth(1).innerText());

  // 키보드: Alt+Shift+↓ 로 아래로 이동
  await paras.nth(0).click();
  await page.keyboard.press('End');
  // 편집기가 DOM 선택을 읽을 시간을 준다
  await page.waitForTimeout(200);
  await page.keyboard.press('Alt+Shift+ArrowDown');
  await expect(paras.nth(1)).toHaveText('셋째 블록');
});

test('선택 영역 버블 메뉴로 글자색 지정', async ({ page }) => {
  const { editor } = await openNewDoc(page, 'E2E 버블 메뉴');
  await page.keyboard.type('색을 바꿀 문장');
  await page.keyboard.press('Shift+Home');
  const bubble = page.getByTestId('bubble-menu');
  await expect(bubble).toBeVisible();
  await bubble.getByTestId('bubble-color').click();
  await page.locator('[data-color-swatch="text-red"]').click();
  await expect(editor.locator('span[data-text-color="red"]')).toHaveText('색을 바꿀 문장');
  // 굵게도 버블에서
  await bubble.getByRole('button', { name: /굵게/ }).click();
  await expect(editor.locator('strong')).toContainText('색을 바꿀 문장');
});

test('마크다운 붙여넣기 → 블록 변환', async ({ page }) => {
  const { editor } = await openNewDoc(page, 'E2E 마크다운');
  const md = '## 회의 안건\n\n- 첫 번째\n- 두 번째\n\n1. 하나\n2. 둘\n\n- [ ] 할 일\n\n> 인용\n\n```js\nconst a = 1;\n```\n\n**굵게** 와 [링크](https://example.com)';
  await page.evaluate((text) => {
    const target = document.querySelector('.ProseMirror') as HTMLElement;
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, md);
  await expect(editor.locator('h2')).toHaveText('회의 안건');
  await expect(editor.locator('ul:not([data-type]) > li')).toHaveCount(2);
  await expect(editor.locator('ol > li')).toHaveCount(2);
  await expect(editor.locator('ul[data-type="taskList"] > li')).toHaveCount(1);
  await expect(editor.locator('blockquote')).toContainText('인용');
  await expect(editor.locator('.doc-code-block select.doc-code-lang')).toHaveValue('javascript');
  await expect(editor.locator('strong')).toHaveText('굵게');
  await expect(editor.locator('a[href="https://example.com"]')).toHaveText('링크');

  // 입력 규칙: "# " → 제목, "[] " → 체크리스트, "---" → 구분선
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('# 입력 규칙 제목');
  await expect(editor.locator('h1')).toHaveText('입력 규칙 제목');
  await page.keyboard.press('Enter');
  await page.keyboard.type('[] 체크 항목');
  await expect(editor.locator('ul[data-type="taskList"] > li')).toHaveCount(2);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('---');
  await expect(editor.locator('hr')).toHaveCount(1);
});

test('큰 문서(2,500 블록)에서도 입력·핸들 이동이 빠르다', async ({ page }) => {
  await loginAs(page);
  const created = await apiAs(page, 'POST', '/documents', { title: 'E2E 큰 문서' });
  const blocks: unknown[] = [{ type: 'tableOfContents' }];
  for (let i = 0; i < 2500; i++) {
    if (i % 50 === 0) blocks.push({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: `구역 ${i / 50}` }] });
    else if (i % 200 === 7) blocks.push({ type: 'codeBlock', attrs: { language: 'typescript' }, content: [{ type: 'text', text: `const v${i} = ${i};\nfunction f${i}() { return v${i}; }` }] });
    else if (i % 10 === 3) blocks.push({ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: `항목 ${i}` }] }] }] });
    else blocks.push({ type: 'paragraph', content: [{ type: 'text', text: `문단 ${i} — 노션을 대체하는 문서 편집기 성능 확인용 문장입니다.`, marks: i % 5 === 0 ? [{ type: 'bold' }] : undefined }] });
  }
  const put = await apiAs(page, 'PUT', `/documents/${created.body.id}/content`, { content: { type: 'doc', content: blocks }, baseVersion: created.body.version });
  expect(put.status).toBe(200);
  await page.goto(`/admin/docs/${created.body.id}`);
  const editor = page.locator('.ProseMirror').first();
  await expect(editor.locator(':scope > p').nth(2000)).toBeAttached({ timeout: 30_000 });
  await expect(editor).toHaveAttribute('contenteditable', 'true');

  // 측정 시작: 긴 작업(50ms 초과) 기록
  await page.evaluate(() => {
    const w = window as unknown as { __long: number[] };
    w.__long = [];
    new PerformanceObserver((list) => list.getEntries().forEach((e) => w.__long.push(e.duration))).observe({ type: 'longtask', buffered: false });
  });
  const target = editor.locator(':scope > p').nth(1200);
  await target.scrollIntoViewIfNeeded();
  await target.click();
  await page.keyboard.press('End');
  const t0 = Date.now();
  await page.keyboard.type(' 빠르게 입력하는 문장 abcdefghij', { delay: 0 });
  const typing = Date.now() - t0;
  await expect(target).toContainText('빠르게 입력하는 문장 abcdefghij');

  // 마우스를 블록 위로 여러 번 움직여도 (핸들 위치 갱신) 긴 작업이 생기지 않는다
  const box = (await editor.boundingBox())!;
  const t1 = Date.now();
  for (let i = 0; i < 60; i++) await page.mouse.move(box.x + 40, Math.min(box.y + box.height - 5, 200 + (i * 13) % 500));
  const moving = Date.now() - t1;
  await expect(page.getByTestId('block-handle')).toBeVisible();
  const long = await page.evaluate(() => (window as unknown as { __long: number[] }).__long);
  console.log(`큰 문서: 입력 ${typing}ms (27자), 마우스 이동 60회 ${moving}ms, 긴 작업 ${long.length}개 최대 ${Math.round(Math.max(0, ...long))}ms`);
  expect(typing).toBeLessThan(8_000);
  expect(moving).toBeLessThan(6_000);
  expect(Math.max(0, ...long)).toBeLessThan(400);
});
