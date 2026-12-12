/**
 * 브라우저 오류 보고 (자체 수집 — 외부 SaaS 미사용).
 * window.onerror / unhandledrejection / React 오류 경계에서 받은 오류를 /api/v1/monitoring/client-errors 로 보낸다.
 * - 같은 오류(메시지 + 첫 스택 줄 + 화면 경로)는 dedupeMs 안에 한 번만
 * - 한 페이지 로드당 최대 maxPerPage 건
 * - 보내는 내용: 메시지·스택·화면 경로(쿼리 제외)뿐. 입력값·쿠키·저장소 내용은 보내지 않는다
 */
export type ErrorKind = 'error' | 'unhandledrejection' | 'react';

export interface ClientErrorPayload {
  message: string;
  stack?: string;
  route: string;
  kind: ErrorKind;
}

export interface ReporterOptions {
  send: (payload: ClientErrorPayload) => void;
  now?: () => number;
  route?: () => string;
  dedupeMs?: number;
  maxPerPage?: number;
}

const MAX_MESSAGE = 1000;
const MAX_STACK = 6000;

/** 보고할 가치가 없는 브라우저 소음 (확장 프로그램, 크로스 오리진 스크립트, ResizeObserver 경고 등) */
export function isNoise(message: string, stack?: string): boolean {
  if (!message) return true;
  if (/^Script error\.?$/i.test(message)) return true;
  if (/ResizeObserver loop/i.test(message)) return true;
  if (/(chrome|moz|safari|safari-web)-extension:\/\//.test(`${message}\n${stack ?? ''}`)) return true;
  // 네트워크 단절·사용자가 페이지를 떠나며 취소한 요청
  if (/^(AbortError|The user aborted a request)/i.test(message)) return true;
  return false;
}

export function toPayload(err: unknown, kind: ErrorKind, route: string): ClientErrorPayload | null {
  let message: string;
  let stack: string | undefined;
  // API 의 4xx 응답(권한·검증 오류)은 정상 흐름 — 서버 5xx 는 서버에서 이미 기록된다
  const status = (err as { status?: unknown } | null)?.status;
  if (typeof status === 'number') return null;
  if (err instanceof Error) {
    message = `${err.name && !err.message.startsWith(err.name) ? `${err.name}: ` : ''}${err.message}`;
    stack = err.stack;
  } else if (typeof err === 'string') {
    message = err;
  } else {
    try {
      message = JSON.stringify(err) ?? String(err);
    } catch {
      message = String(err);
    }
  }
  message = (message || 'Unknown error').slice(0, MAX_MESSAGE);
  if (isNoise(message, stack)) return null;
  return { message, stack: stack?.slice(0, MAX_STACK), route: route.split(/[?#]/)[0].slice(0, 300), kind };
}

export function dedupeKey(p: ClientErrorPayload): string {
  const firstFrame = (p.stack ?? '').split('\n').find((l) => /\bat\b|@/.test(l))?.replace(/:\d+:\d+\)?$/, '') ?? '';
  return `${p.message.replace(/\d+/g, '#')}|${firstFrame.trim()}|${p.route}`;
}

export function createReporter(opts: ReporterOptions) {
  const now = opts.now ?? (() => Date.now());
  const dedupeMs = opts.dedupeMs ?? 5 * 60_000;
  const maxPerPage = opts.maxPerPage ?? 10;
  const route = opts.route ?? (() => (typeof window === 'undefined' ? '' : window.location.pathname));
  const seen = new Map<string, number>();
  let sent = 0;

  return {
    /** 보냈으면 true */
    report(err: unknown, kind: ErrorKind = 'error'): boolean {
      try {
        if (sent >= maxPerPage) return false;
        const payload = toPayload(err, kind, route());
        if (!payload) return false;
        const key = dedupeKey(payload);
        const t = now();
        const last = seen.get(key);
        if (last !== undefined && t - last < dedupeMs) return false;
        seen.set(key, t);
        if (seen.size > 200) seen.delete(seen.keys().next().value as string);
        sent += 1;
        opts.send(payload);
        return true;
      } catch {
        return false; // 보고 자체가 오류를 일으키지 않게
      }
    },
    get sentCount() {
      return sent;
    },
  };
}

/** 같은 출처 POST (keepalive: 페이지를 떠나는 중에도 전송). 실패는 무시 */
export function beaconSend(payload: ClientErrorPayload): void {
  try {
    void fetch('/api/v1/monitoring/client-errors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      credentials: 'same-origin',
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* 무시 */
  }
}

let shared: ReturnType<typeof createReporter> | null = null;

/** 앱 전체에서 하나만 쓰는 보고기 (오류 경계·전역 핸들러 공용 — 중복 제거를 공유) */
export function sharedReporter() {
  shared ??= createReporter({ send: beaconSend });
  return shared;
}

/** window 전역 핸들러 등록. 해제 함수를 돌려준다 */
export function installGlobalHandlers(reporter = sharedReporter()): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onError = (e: ErrorEvent) => {
    reporter.report(e.error ?? e.message, 'error');
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    reporter.report(e.reason, 'unhandledrejection');
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
