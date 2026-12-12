import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/** public/sw.js 를 그대로 읽어 요청 분류 함수(classifyRequest)를 검사한다 */
type Classify = (req: { method: string; url: string; mode?: string; headers?: { get(name: string): string | null } }, origin: string) => string | null;

function loadSw() {
  const listeners: Record<string, unknown> = {};
  const ctx: Record<string, unknown> = {
    URL,
    self: { addEventListener: (type: string, fn: unknown) => (listeners[type] = fn), location: { origin: 'https://ws.oogam.test' } },
  };
  const source = readFileSync(resolve(__dirname, '../../../public/sw.js'), 'utf8');
  runInNewContext(source, ctx);
  // const 선언은 컨텍스트 속성이 되지 않으므로 소스에서 직접 읽는다
  const version = /const CACHE_VERSION = '([^']+)'/.exec(source)?.[1];
  return { classify: ctx.classifyRequest as Classify, version, listeners };
}

const O = 'https://ws.oogam.test';
const headers = (h: Record<string, string> = {}) => ({ get: (k: string) => h[k.toLowerCase()] ?? null });

describe('sw.js classifyRequest', () => {
  const { classify, version, listeners } = loadSw();

  it('푸시·알림 클릭·구독 갱신·설치·활성화·fetch 핸들러를 등록한다', () => {
    expect(Object.keys(listeners).sort()).toEqual(['activate', 'fetch', 'install', 'notificationclick', 'push', 'pushsubscriptionchange']);
    expect(version).toMatch(/^v\d+$/);
  });

  it('/admin 화면 이동은 navigation (네트워크 우선 + 오프라인 페이지)', () => {
    expect(classify({ method: 'GET', url: `${O}/admin`, mode: 'navigate', headers: headers() }, O)).toBe('navigation');
    expect(classify({ method: 'GET', url: `${O}/admin/my-tasks?x=1`, mode: 'navigate', headers: headers() }, O)).toBe('navigation');
    expect(classify({ method: 'GET', url: `${O}/administrator`, mode: 'navigate', headers: headers() }, O)).toBeNull();
    expect(classify({ method: 'GET', url: `${O}/about`, mode: 'navigate', headers: headers() }, O)).toBeNull();
  });

  it('/_next/static GET 은 static (캐시 우선)', () => {
    expect(classify({ method: 'GET', url: `${O}/_next/static/chunks/app-abc123.js`, mode: 'no-cors', headers: headers() }, O)).toBe('static');
    expect(classify({ method: 'GET', url: `${O}/_next/static/css/x.css`, mode: 'cors', headers: headers() }, O)).toBe('static');
  });

  it('API·GET 이 아닌 요청·Authorization·다른 출처는 가로채지 않는다', () => {
    expect(classify({ method: 'GET', url: `${O}/api/v1/notifications`, mode: 'cors', headers: headers() }, O)).toBeNull();
    expect(classify({ method: 'GET', url: `${O}/api/v1/auth/me`, mode: 'navigate', headers: headers() }, O)).toBeNull();
    expect(classify({ method: 'POST', url: `${O}/admin`, mode: 'navigate', headers: headers() }, O)).toBeNull();
    expect(classify({ method: 'POST', url: `${O}/_next/static/a.js`, mode: 'cors', headers: headers() }, O)).toBeNull();
    expect(classify({ method: 'GET', url: `${O}/_next/static/a.js`, mode: 'cors', headers: headers({ authorization: 'Bearer x' }) }, O)).toBeNull();
    expect(classify({ method: 'GET', url: 'https://cdn.jsdelivr.net/_next/static/a.js', mode: 'cors', headers: headers() }, O)).toBeNull();
    expect(classify({ method: 'GET', url: 'https://evil.test/admin', mode: 'navigate', headers: headers() }, O)).toBeNull();
  });

  it('그 외 같은 출처 자원(이미지·manifest 등)은 가로채지 않는다', () => {
    expect(classify({ method: 'GET', url: `${O}/pwa/icon-192.png`, mode: 'no-cors', headers: headers() }, O)).toBeNull();
    expect(classify({ method: 'GET', url: `${O}/_next/image?url=x`, mode: 'no-cors', headers: headers() }, O)).toBeNull();
  });
});
