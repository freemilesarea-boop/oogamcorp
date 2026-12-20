import { EMPLOYMENT_TYPE_LABELS, type CareerMeta, type PublicPost } from './types';

/**
 * 직접 만든 화면(HTML) 안의 자리표시를 사이트 데이터로 채운다.
 * - `<!--oogam:이름-->` 한 줄: 그 자리에 넣는다.
 * - `<!--oogam:이름--> … <!--/oogam:이름-->`: 사이의 내용(예시로 적어 둔 카드)을 바꿔 넣는다.
 *   예시 카드를 감싸 두면 이 기능이 없는 화면(편집기 미리보기 등)에서는 예시가 그대로 보인다.
 */
export type HtmlSlots = Record<string, string>;

const NAME_RE = /^[a-z0-9-]{1,40}$/;

export function fillHtmlSlots(html: string, slots: HtmlSlots | undefined): string {
  if (!slots || !html.includes('oogam:')) return html;
  let out = html;
  for (const [name, value] of Object.entries(slots)) {
    if (!NAME_RE.test(name)) continue;
    const pair = new RegExp(`<!--\\s*oogam:${name}\\s*-->[\\s\\S]*?<!--\\s*/oogam:${name}\\s*-->`, 'g');
    const single = new RegExp(`<!--\\s*oogam:${name}\\s*-->`, 'g');
    // 바꿔 넣는 값의 $ 가 치환 패턴으로 해석되지 않도록 함수로 넘긴다
    out = out.replace(pair, () => value).replace(single, () => value);
  }
  return out;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function careerClosed(meta: CareerMeta, now = Date.now()): boolean {
  if (!meta.deadline) return false;
  const end = new Date(`${meta.deadline}T23:59:59+09:00`);
  return !Number.isNaN(+end) && end.getTime() < now;
}

/**
 * 채용 공고 목록 — 채용 페이지 HTML 의 'Open Positions' 카드와 같은 모양(인라인 스타일 그대로)으로 만든다.
 * 화면 쪽 반응형 규칙이 style 속성으로 카드를 찾으므로 스타일 문자열을 바꾸지 않는다.
 */
export function careerListHtml(jobs: Pick<PublicPost, 'slug' | 'title' | 'excerpt' | 'metadata'>[], opts: { emptyTitle?: string; now?: number } = {}): string {
  if (!jobs.length) {
    return `<div style="padding: 56px 0; border-bottom: 1px solid #E4E4E2; font-size: 17px; line-height: 1.7; color: #6B6B6B">${esc(opts.emptyTitle || '현재 진행 중인 채용이 없습니다.')}</div>`;
  }
  return jobs.map((job) => {
    const m = job.metadata ?? {};
    const closed = careerClosed(m, opts.now);
    const muted = '#8A8A8A';
    const titleColor = closed ? muted : '#141414';
    const descColor = closed ? muted : '#555555';
    const valueColor = closed ? '#6B6B6B' : '#141414';
    const badge = closed
      ? '<span style="font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 999px; background: #EDEDEB; color: #6B6B6B">접수 마감</span>'
      : '<span style="font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 999px; background: #FFF1EC; color: #FF4D1C">채용 중</span>';
    const meta: [string, string][] = [
      ['근무지', m.location || '—'],
      ['고용 형태', m.employmentType ? EMPLOYMENT_TYPE_LABELS[m.employmentType] ?? m.employmentType : '—'],
      ['접수 마감', m.deadline ? m.deadline.replaceAll('-', '.') : '상시 채용'],
    ];
    const metaHtml = meta.map(([k, v]) => `<div style="display: flex; flex-direction: column; gap: 6px"><span style="font-size: 13px; color: #8A8A8A">${k}</span><span style="font-size: 15px; font-weight: 600; color: ${valueColor}">${esc(v)}</span></div>`).join('');
    const team = m.team ? `<span style="font-size: 13px; font-weight: 700; color: ${muted}">${esc(m.team)}</span>` : '';
    const excerpt = job.excerpt ? ` <div style="font-size: 15px; color: ${descColor}; margin-top: 8px">${esc(job.excerpt)}</div>` : '';
    return `<a href="/careers/${encodeURIComponent(job.slug)}" style="text-decoration: none; color: inherit; display: grid; grid-template-columns: 1fr 420px 120px; gap: 40px; align-items: center; padding: 36px 0; border-bottom: 1px solid #E4E4E2"> <div><div style="display: flex; align-items: center; gap: 10px">${team}${badge}</div> <div style="font-size: 28px; font-weight: 800; letter-spacing: -0.04em; margin-top: 10px; color: ${titleColor}">${esc(job.title)}</div>${excerpt}</div> <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px">${metaHtml}</div> <span style="justify-self: end; display: inline-flex; align-items: center; justify-content: center; height: 44px; padding: 0 20px; border-radius: 999px; border: 1.5px solid #141414; font-size: 14px; font-weight: 700; white-space: nowrap">공고 보기</span> </a>`;
  }).join('');
}
