import { describe, expect, it } from 'vitest';
import { createReporter, dedupeKey, isNoise, toPayload, type ClientErrorPayload } from './reporter';

function setup(opts: { dedupeMs?: number; maxPerPage?: number } = {}) {
  const sent: ClientErrorPayload[] = [];
  let t = 1_000_000;
  let route = '/admin/docs';
  const r = createReporter({ send: (p) => sent.push(p), now: () => t, route: () => route, ...opts });
  return { r, sent, advance: (ms: number) => { t += ms; }, go: (p: string) => { route = p; } };
}

describe('client error reporter', () => {
  it('같은 오류는 중복 제거 시간 안에 한 번만 보낸다', () => {
    const { r, sent, advance } = setup({ dedupeMs: 60_000 });
    const err = new TypeError('x is undefined');
    expect(r.report(err)).toBe(true);
    expect(r.report(err)).toBe(false);
    expect(r.report(new TypeError('x is undefined'))).toBe(false);
    advance(61_000);
    expect(r.report(err)).toBe(true);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ message: 'TypeError: x is undefined', route: '/admin/docs', kind: 'error' });
  });

  it('숫자만 다른 메시지는 같은 오류로 본다, 화면이 다르면 별개', () => {
    const { r, sent, go } = setup();
    r.report('Row 12 failed');
    r.report('Row 99 failed');
    go('/admin/projects?tab=1');
    r.report('Row 12 failed');
    expect(sent).toHaveLength(2);
    expect(sent[1].route).toBe('/admin/projects');
  });

  it('페이지당 최대 건수를 넘기지 않는다', () => {
    const { r, sent } = setup({ maxPerPage: 3 });
    for (let i = 0; i < 10; i++) r.report(new Error(`distinct error ${String.fromCharCode(97 + i)}`));
    expect(sent).toHaveLength(3);
    expect(r.sentCount).toBe(3);
  });

  it('브라우저 소음과 API 4xx 는 보내지 않는다', () => {
    const { r, sent } = setup();
    expect(r.report('Script error.')).toBe(false);
    expect(r.report(new Error('ResizeObserver loop completed with undelivered notifications.'))).toBe(false);
    const apiErr = Object.assign(new Error('권한이 없습니다.'), { status: 403 });
    expect(r.report(apiErr, 'unhandledrejection')).toBe(false);
    expect(sent).toHaveLength(0);
    expect(isNoise('boom', 'at x (chrome-extension://abc/x.js:1:1)')).toBe(true);
  });

  it('긴 메시지·스택은 자르고, 문자열이 아닌 값도 처리한다', () => {
    const p = toPayload({ code: 1 }, 'unhandledrejection', '/a?b=c')!;
    expect(p.message).toBe('{"code":1}');
    expect(p.route).toBe('/a');
    const long = toPayload(new Error('a'.repeat(5000)), 'error', '/')!;
    expect(long.message.length).toBeLessThanOrEqual(1000);
  });

  it('중복 키는 스택의 줄·열 번호를 무시한다', () => {
    const a = dedupeKey({ message: 'x', stack: 'Error: x\n    at f (https://s/a.js:1:10)', route: '/', kind: 'error' });
    const b = dedupeKey({ message: 'x', stack: 'Error: x\n    at f (https://s/a.js:1:99)', route: '/', kind: 'error' });
    expect(a).toBe(b);
  });
});
