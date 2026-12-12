import { expect, test } from '@playwright/test';
import { loginAs } from './helpers';

/** 한국 날짜 기준 n일 뒤 (YYYY-MM-DD) */
const kstPlus = (n: number) => new Date(Date.now() + 9 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

test('회의실 등록 → 예약 → 겹치는 시간 예약 시 오류 → 내 예약 목록에 표시', async ({ page }) => {
  await loginAs(page);
  const suffix = Date.now().toString(36);
  const room = `소회의실 ${suffix}`;
  const title = `주간 회의 ${suffix}`;
  const day = kstPlus(3);

  await page.goto('/admin/reservations');
  await expect(page.getByRole('heading', { name: '회의실·장비 예약' })).toBeVisible();

  // 자원(회의실) 등록
  await page.getByRole('button', { name: '자원 등록' }).click();
  const rd = page.getByRole('dialog');
  await rd.getByLabel('이름').fill(room);
  await rd.getByLabel('위치').fill('본관 2층');
  await rd.getByLabel('수용 인원').fill('6');
  await rd.getByRole('button', { name: '저장' }).click();
  await expect(page.getByText('자원을 등록했습니다.')).toBeVisible();
  await expect(rd).toBeHidden();
  // 타임라인에 새 회의실 열이 보인다
  await expect(page.getByRole('grid', { name: '예약 타임라인' }).getByText(room)).toBeVisible();

  // 예약
  await page.getByRole('button', { name: '예약하기' }).first().click();
  let d = page.getByRole('dialog');
  await d.getByLabel('자원').selectOption({ label: `[회의실] ${room} · 본관 2층 · 6명` });
  await d.getByLabel('제목').fill(title);
  await d.getByLabel('날짜').fill(day);
  await d.getByLabel('시작').fill('10:00');
  await d.getByLabel('종료').fill('11:00');
  await expect(d.getByText('예약할 수 있는 시간입니다')).toBeVisible();
  await d.getByRole('button', { name: '예약하기' }).click();
  await expect(page.getByText('예약했습니다.')).toBeVisible();
  await expect(d).toBeHidden();

  // 겹치는 시간 → 오류
  await page.getByRole('button', { name: '예약하기' }).first().click();
  d = page.getByRole('dialog');
  await d.getByLabel('자원').selectOption({ label: `[회의실] ${room} · 본관 2층 · 6명` });
  await d.getByLabel('제목').fill('겹치는 회의');
  await d.getByLabel('날짜').fill(day);
  await d.getByLabel('시작').fill('10:30');
  await d.getByLabel('종료').fill('11:30');
  await d.getByRole('button', { name: '예약하기' }).click();
  await expect(d.getByRole('alert')).toContainText('이미 예약된 시간입니다');
  await expect(d.getByRole('alert')).toContainText('10:00~11:00');
  await d.getByRole('button', { name: '닫기', exact: true }).first().click();
  await expect(d).toBeHidden();

  // 내 예약 목록
  await page.getByRole('tab', { name: '내 예약' }).click();
  const list = page.getByRole('list', { name: '내 예약 목록' });
  await expect(list.getByText(title)).toBeVisible();
  await expect(list.getByText('겹치는 회의')).toHaveCount(0);
  await expect(list.getByText('확정').first()).toBeVisible();
});
