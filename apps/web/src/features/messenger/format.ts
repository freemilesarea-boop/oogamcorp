/** 메시지 본문 표시·멘션 처리 (순수 함수 — 테스트 대상) */

export type Segment =
  | { type: 'text'; text: string }
  | { type: 'mention'; text: string; userId: string | null; all?: boolean }
  | { type: 'link'; text: string; href: string; internal: boolean };

export const ALL_MENTIONS = ['@채널', '@전체'];

const URL_RE = /(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])|(\/admin\/[A-Za-z0-9\-_/?=&%.]+)/g;

/** 안전한 링크만: http(s) 와 사내 /admin 경로 */
export function safeHref(raw: string): string | null {
  if (raw.startsWith('/admin/')) return raw;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * 본문을 텍스트·멘션·링크 조각으로 나눈다.
 * 멘션은 서버가 확정한 사용자(mentions)의 이름과 일치하는 '@이름'만 강조한다.
 */
export function tokenize(body: string, mentioned: { id: string; name: string }[], mentionAll = false, origin?: string): Segment[] {
  const names = [...mentioned].sort((a, b) => b.name.length - a.name.length);
  const out: Segment[] = [];
  const pushText = (text: string) => {
    if (!text) return;
    // 멘션 분리
    let rest = text;
    while (rest) {
      let best: { idx: number; len: number; seg: Segment } | null = null;
      for (const n of names) {
        const token = `@${n.name}`;
        const idx = rest.indexOf(token);
        if (idx >= 0 && (!best || idx < best.idx)) best = { idx, len: token.length, seg: { type: 'mention', text: token, userId: n.id } };
      }
      if (mentionAll) {
        for (const token of ALL_MENTIONS) {
          const idx = rest.indexOf(token);
          if (idx >= 0 && (!best || idx < best.idx)) best = { idx, len: token.length, seg: { type: 'mention', text: token, userId: null, all: true } };
        }
      }
      if (!best) {
        appendText(out, rest);
        break;
      }
      appendText(out, rest.slice(0, best.idx));
      out.push(best.seg);
      rest = rest.slice(best.idx + best.len);
    }
  };
  let last = 0;
  for (const m of body.matchAll(URL_RE)) {
    const raw = m[0];
    const idx = m.index ?? 0;
    pushText(body.slice(last, idx));
    const href = safeHref(raw);
    if (href) {
      const internal = href.startsWith('/admin/') || (!!origin && href.startsWith(`${origin}/admin/`));
      out.push({ type: 'link', text: raw, href: internal && origin && href.startsWith(origin) ? href.slice(origin.length) : href, internal });
    } else pushText(raw);
    last = idx + raw.length;
  }
  pushText(body.slice(last));
  return out;
}

function appendText(out: Segment[], text: string) {
  if (!text) return;
  const prev = out[out.length - 1];
  if (prev?.type === 'text') prev.text += text;
  else out.push({ type: 'text', text });
}

/** 사내 링크 카드 이름 */
export function internalLinkLabel(href: string): string | null {
  const path = href.split('?')[0];
  if (/^\/admin\/docs\/[0-9a-f-]{36}/.test(path)) return '문서';
  if (/^\/admin\/projects\/[0-9a-f-]{36}/.test(path)) return '프로젝트';
  if (/^\/admin\/databases\/[0-9a-f-]{36}/.test(path)) return '데이터베이스';
  if (path.startsWith('/admin/calendar')) return '일정';
  if (path.startsWith('/admin/my-tasks') || /\/tasks?\//.test(path)) return '업무';
  if (path.startsWith('/admin/announcements')) return '공지';
  if (path.startsWith('/admin/messenger')) return '메시지';
  return null;
}

/** 보낼 본문에서 실제로 남아 있는 멘션만 추린다 */
export function collectMentions(body: string, picked: { id: string; name: string }[]): { mentionIds: string[]; mentionAll: boolean } {
  const ids = [...new Map(picked.filter((p) => body.includes(`@${p.name}`)).map((p) => [p.id, p.id])).values()];
  return { mentionIds: ids, mentionAll: ALL_MENTIONS.some((t) => body.includes(t)) };
}

/** 커서 앞에서 작성 중인 '@검색어' (없으면 null) */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /(^|\s)@([^\s@]{0,20})$/.exec(before);
  if (!m) return null;
  return { start: caret - m[2].length - 1, query: m[2] };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

/** 날짜 구분선 라벨 */
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const same = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (same(d, now)) return '오늘';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (same(d, y)) return '어제';
  return d.toLocaleDateString('ko-KR', { year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
}

export function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
}
