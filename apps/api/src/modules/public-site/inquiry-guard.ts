import { createHmac, timingSafeEqual } from 'node:crypto';
import { loadConfig } from '../../config/configuration';

/**
 * 공개 문의 폼 스팸 방지 규칙 (10단계).
 * - 양식 토큰: 폼을 연 시각을 서버 비밀값(IP_HASH_SALT 파생 키)으로 서명. 토큰 없이 직접 POST 하는 봇을 걸러낸다.
 * - 작성 시간: 폼을 연 뒤 MIN_FILL_MS 안에 제출되면 봇으로 보고 조용히 폐기 (성공처럼 응답).
 * - IP 해시 기준 접수 제한: 서버리스(인스턴스별 메모리)에서도 동작하도록 DB 로 센다.
 */

/** 개인정보 수집·이용 안내문 버전. 문구(contact-form.tsx·개인정보처리방침)를 바꾸면 함께 올린다 */
export const INQUIRY_CONSENT_VERSION = '2026-12-14';
/** 폼을 연 뒤 이 시간 안의 제출은 사람으로 보기 어렵다 */
export const MIN_FILL_MS = 3_000;
/** 양식 토큰 유효 시간 */
export const FORM_TOKEN_TTL_MS = 24 * 60 * 60_000;
/** 같은 IP(해시) 접수 제한: 10분에 5건 (INQUIRY_RATE_LIMIT 로 조정, 테스트 환경은 사실상 무제한) */
export const RATE_WINDOW_MS = 10 * 60_000;
export function inquiryRateLimit(): number {
  const n = Number(process.env.INQUIRY_RATE_LIMIT);
  if (Number.isInteger(n) && n > 0) return n;
  return loadConfig().env === 'test' ? 10_000 : 5;
}
/** 본문 링크가 이보다 많으면 스팸 상태로 저장(알림 없음) */
export const MAX_LINKS = 3;

function key(): Buffer {
  return createHmac('sha256', loadConfig().ipHashSalt).update('inquiry-form-token/v1').digest();
}

function sign(issuedAt: number): string {
  return createHmac('sha256', key()).update(String(issuedAt)).digest('base64url');
}

export function issueFormToken(now = Date.now()): string {
  return `${now}.${sign(now)}`;
}

export type FormTokenCheck = { ok: true; ageMs: number } | { ok: false; reason: 'missing' | 'invalid' | 'expired' };

export function verifyFormToken(token: string | undefined | null, now = Date.now()): FormTokenCheck {
  if (!token) return { ok: false, reason: 'missing' };
  const m = /^(\d{10,16})\.([A-Za-z0-9_-]{20,100})$/.exec(token);
  if (!m) return { ok: false, reason: 'invalid' };
  const issuedAt = Number(m[1]);
  const expected = Buffer.from(sign(issuedAt));
  const given = Buffer.from(m[2]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: 'invalid' };
  const ageMs = now - issuedAt;
  // 미래 시각(시계 오차 1분 초과)·만료 토큰 거부
  if (ageMs < -60_000 || ageMs > FORM_TOKEN_TTL_MS) return { ok: false, reason: 'expired' };
  return { ok: true, ageMs };
}

/** 본문 속 링크 수 (http(s)://, www.) */
export function countLinks(text: string): number {
  return (text.match(/\bhttps?:\/\/|\bwww\./gi) ?? []).length;
}
