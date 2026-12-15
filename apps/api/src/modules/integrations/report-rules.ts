import type { ReportSeverity, ReportStatus } from '@prisma/client';

export function reportLink(id: string): string {
  return `/admin/reports?id=${id}`;
}

/**
 * 메신저 '알림함'에도 보내는 외부 리포트 종류 (kind).
 * 정기점검 요약(듣다 09시·21시 점검)만 보낸다 — 매시간 경보까지 넣으면 메신저가 소음이 된다.
 */
export const MESSENGER_REPORT_KINDS: readonly string[] = ['store_check_report'];

export function postsToMessenger(kind: string | null | undefined): boolean {
  return !!kind && MESSENGER_REPORT_KINDS.includes(kind);
}

/** 출처별 리포트 대화방 키 (조직 + 출처). 같은 출처의 리포트는 한 방에 모인다 */
export function reportRoomKey(organizationId: string, source: string): string {
  return `report:${organizationId}:${source}`;
}

/** 리포트 대화방 이름 (예: "듣다 리포트") */
export function reportRoomName(source: string): string {
  return `${source} 리포트`.slice(0, 80);
}

/**
 * 메신저 메시지용 텍스트: 줄바꿈은 살리고 마크다운 기호만 걷어낸다.
 * (메신저는 일반 텍스트 + 줄바꿈으로 표시한다)
 */
export function markdownToChatText(md: string, max = 3500): string {
  const text = md
    .replace(/\r\n/g, '\n')
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, '$1 ($2)')
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
    .replace(/^([ \t]*)[-*+][ \t]+/gm, '$1• ')
    .replace(/^[ \t]{0,3}>[ \t]?/gm, '')
    .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
    .replace(/^[ \t]*([-*_][ \t]*){3,}$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** 아직 처리되지 않은(열린) 상태 */
export const OPEN_STATUSES: ReportStatus[] = ['NEW', 'ACKNOWLEDGED', 'IN_PROGRESS'];

export const STATUS_LABELS: Record<ReportStatus, string> = {
  NEW: '신규',
  ACKNOWLEDGED: '확인함',
  IN_PROGRESS: '처리 중',
  RESOLVED: '해결',
  IGNORED: '무시',
};

/** 묶음의 대표 중요도를 고를 때 쓰는 순위 (높을수록 심각) */
export const SEVERITY_RANK: Record<ReportSeverity, number> = { SUCCESS: 0, INFO: 1, WARNING: 2, ERROR: 3 };

/**
 * 반복 알림을 한 묶음으로 모으기 위한 제목 정규화.
 * UUID·날짜·시각·숫자를 '#' 로 바꾸고 공백을 정리한다. (예: "NOC 경보: 3곳 응답 없음 (12:05)" → "noc 경보: #곳 응답 없음 (#)")
 */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '#')
    .replace(/\b[0-9a-f]{12,}\b/g, '#')
    .replace(/\d+/g, '#')
    .replace(/#(?:\s*[-./:T,]\s*#)+/g, '#')
    .replace(/#(?:\s*#)+/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface GroupIdentity {
  source: string;
  kind: string | null;
  pattern: string;
}

/** 묶음 식별자 (URL 에 그대로 쓸 수 있는 base64url) */
export function encodeGroupKey(g: GroupIdentity): string {
  return Buffer.from(JSON.stringify([g.source, g.kind, g.pattern]), 'utf8').toString('base64url');
}

export function decodeGroupKey(key: string): GroupIdentity | null {
  try {
    const v: unknown = JSON.parse(Buffer.from(key, 'base64url').toString('utf8'));
    if (!Array.isArray(v) || v.length !== 3) return null;
    const [source, kind, pattern] = v as unknown[];
    if (typeof source !== 'string' || typeof pattern !== 'string' || (kind !== null && typeof kind !== 'string')) return null;
    return { source, kind, pattern };
  } catch {
    return null;
  }
}

/**
 * 자동 해결 규칙: up 종류의 리포트가 오면 같은 조직·출처에서 대상이 같은 열린 down 리포트를 해결 처리한다.
 * 새 짝이 생기면 여기에 추가한다.
 */
export const AUTO_RESOLVE_RULES: { down: string; up: string }[] = [
  { down: 'brand_player_down', up: 'brand_player_recovered' },
];

/**
 * 제목에서 대상(예: 매장명)을 뽑는다 — 마지막 대시(-, –, —) 또는 콜론 뒤의 글자.
 * 구분자가 없으면 null (제목만으로는 같은 대상인지 판단하지 않는다)
 */
export function titleSubject(title: string): string | null {
  const m = title.match(/(?:\s[-–—]\s|[-–—:]\s*)([^-–—:]+)$/);
  const s = m?.[1]?.trim().toLowerCase();
  return s ? s.replace(/\s+/g, ' ') : null;
}

/** dedupeKey 에서 종류 이름과 down/up 같은 상태 단어를 걷어 낸 대상 부분 */
export function dedupeSubject(dedupeKey: string | null | undefined, kinds: string[]): string | null {
  if (!dedupeKey) return null;
  let s = dedupeKey.toLowerCase();
  for (const k of kinds) s = s.split(k.toLowerCase()).join(' ');
  s = s
    .replace(/\b(down|up|recovered|recovery|restored|outage)\b/g, ' ')
    .replace(/[\s:_/|-]+/g, ' ')
    .trim();
  return s || null;
}

/** 복구 알림(up)과 장애 알림(down)이 같은 대상을 가리키는지 (제목 또는 dedupeKey 로 판단) */
export function sameSubject(
  up: { title: string; dedupeKey: string | null },
  down: { title: string; dedupeKey: string | null },
  rule: { down: string; up: string },
): boolean {
  const kinds = [rule.down, rule.up];
  const ud = dedupeSubject(up.dedupeKey, kinds);
  const dd = dedupeSubject(down.dedupeKey, kinds);
  if (ud && dd && ud === dd) return true;
  const ut = titleSubject(up.title);
  const dt = titleSubject(down.title);
  return !!ut && ut === dt;
}

/** KST 기준 날짜 (YYYY-MM-DD) */
export function kstYmd(d: Date): string {
  return new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}
