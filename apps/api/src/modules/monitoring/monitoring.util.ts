import { createHash } from 'node:crypto';

/** 오류 메시지·스택 길이 제한 */
export const MAX_MESSAGE = 1000;
export const MAX_STACK = 8000;
export const MAX_ROUTE = 300;
export const MAX_UA = 300;

/**
 * 오류 메시지·스택·경로에서 개인정보와 비밀값으로 보이는 부분을 가린다.
 * (이메일, Bearer/JWT 토큰, 키=값 형태의 비밀번호·토큰, DB 연결 문자열의 자격 증명, 긴 무작위 문자열)
 */
export function scrub(text: string): string {
  return text
    .replace(/(postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?):\/\/[^@\s/]*@/gi, '$1://***@')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, '[token]')
    .replace(/\b(sb_secret|sk|pk|og|ghp|xox[abp])_[A-Za-z0-9_-]{8,}/g, '[token]')
    .replace(/((?:password|passwd|pwd|pass|token|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|cookie|session|csrf|otp|code)["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi, '$1[redacted]')
    .replace(/\b(?=[A-Za-z0-9+_-]*\d)(?=[A-Za-z0-9+_-]*[A-Za-z])[A-Za-z0-9+_-]{32,}={0,2}/g, '[token]');
}

/** 같은 오류를 하나로 묶기 위한 정규화 (UUID·숫자·긴 16진수·따옴표 안 값 제거) */
export function normalizeMessage(message: string): string {
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/\b[0-9a-f]{12,}\b/gi, '<hex>')
    .replace(/\d+/g, '<n>')
    .replace(/(["'`])(?:(?!\1).){1,200}\1/g, '<str>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

const STACK_LINE = /^\s*at\s+/;

/** 스택에서 "at ..." 줄만 남긴다 (메시지 부분에 포함될 수 있는 쿼리 인자 등 제거) */
export function stackFrames(stack: string | undefined | null): string[] {
  if (!stack) return [];
  return stack.split('\n').filter((l) => STACK_LINE.test(l) || /^\s*\S+@\S+:\d+/.test(l)).map((l) => l.trim()).slice(0, 50);
}

/** 우리 코드의 첫 프레임 (라인·열 번호와 경로 앞부분, 번들 해시를 제거해 배포 간에도 같은 지문이 되게) */
export function topFrame(frames: string[]): string {
  const own = frames.find((f) => !/node_modules|node:internal|\(internal\//.test(f)) ?? frames[0] ?? '';
  return own
    .replace(/:\d+(:\d+)?\)?$/, '')
    .replace(/\?[^\s)]*/g, '')
    .replace(/(?:[A-Za-z]:)?[^\s()]*[\\/]/g, '')
    .replace(/[.-][0-9a-f]{6,}(?=\.)/gi, '')
    .replace(/[()]/g, '')
    .trim();
}

export function fingerprint(source: string, message: string, frames: string[], route?: string | null): string {
  // 스택이 없으면(예: 브라우저 외부 스크립트 오류) 라우트로 구분
  const anchor = frames.length ? topFrame(frames) : route ?? '';
  return createHash('sha256').update(`${source}|${normalizeMessage(message)}|${anchor}`).digest('hex').slice(0, 64);
}

/** 오류 객체 → 저장 가능한 메시지·스택 (Prisma 오류는 쿼리 인자가 담긴 코드 프레임을 버리고 마지막 줄만) */
export function describeError(err: unknown): { name: string; message: string; stack: string | null } {
  const e = err as { name?: string; message?: unknown; stack?: string; code?: string } | null;
  const name = (e && typeof e.name === 'string' && e.name) || 'Error';
  let message = e && typeof e.message === 'string' ? e.message : String(err ?? 'Unknown error');
  if (name.startsWith('PrismaClient')) {
    const lines = message.split('\n').map((l) => l.trim()).filter(Boolean);
    message = `${e?.code ? `${e.code} ` : ''}${lines[lines.length - 1] ?? 'Prisma error'}`;
  }
  message = scrub(message).slice(0, MAX_MESSAGE);
  const frames = stackFrames(e?.stack);
  const stack = frames.length ? scrub(`${name}: ${message}\n${frames.map((f) => `    ${f}`).join('\n')}`).slice(0, MAX_STACK) : null;
  return { name, message, stack };
}

/** 경로에서 쿼리·해시 제거 후 가리기 */
export function cleanPath(path: string | undefined | null): string | null {
  if (!path) return null;
  return scrub(path.split(/[?#]/)[0]).slice(0, MAX_ROUTE) || null;
}

/** 시간 버킷 (UTC 정시) */
export function hourBucket(d: Date): Date {
  const b = new Date(d);
  b.setUTCMinutes(0, 0, 0);
  return b;
}
