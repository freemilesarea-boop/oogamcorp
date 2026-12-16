import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CMS_HTML_FRAME_PATH } from '@oogam/shared';
import { HTML_FRAME_PATH, middleware } from './middleware';

const req = (path: string) => new NextRequest(new URL(path, 'https://oogam.test'));

describe('middleware: 공개 웹 공유(/s/…)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('워크스페이스 CMS 배포: 공유 화면·API 허용, 색인·리퍼러·캐시 금지', () => {
    vi.stubEnv('NEXT_PUBLIC_DATA_SOURCE', 'cms');
    vi.stubEnv('NEXT_PUBLIC_WORKSPACE_ENABLED', '1');
    const page = middleware(req('/s/abcdefghijklmnopqrstuvwxyz012345'));
    expect(page.status).toBe(200);
    expect(page.headers.get('x-robots-tag')).toContain('noindex');
    expect(page.headers.get('referrer-policy')).toBe('no-referrer');
    expect(page.headers.get('cache-control')).toBe('no-store');
    expect(middleware(req('/api/v1/share/abcdefghijklmnopqrstuvwxyz012345')).status).toBe(200);
  });

  it('문서 기능이 없는 CMS 배포·정적 배포에서는 404', () => {
    vi.stubEnv('NEXT_PUBLIC_DATA_SOURCE', 'cms');
    vi.stubEnv('NEXT_PUBLIC_WORKSPACE_ENABLED', '0');
    expect(middleware(req('/s/abcdefghijklmnopqrstuvwxyz012345')).status).toBe(404);
    expect(middleware(req('/api/v1/share/abcdefghijklmnopqrstuvwxyz012345')).status).toBe(404);
    vi.stubEnv('NEXT_PUBLIC_DATA_SOURCE', 'static');
    expect(middleware(req('/s/abcdefghijklmnopqrstuvwxyz012345')).status).toBe(404);
  });

  it('사이트 접근 비밀번호가 있어도 공개 공유는 Basic 인증을 묻지 않는다', () => {
    vi.stubEnv('SITE_ACCESS_PASSWORD', 'secret-pass');
    expect(middleware(req('/s/abcdefghijklmnopqrstuvwxyz012345')).status).toBe(200);
    expect(middleware(req('/admin/docs')).status).toBe(401);
  });
});

describe('middleware: 직접 만든 화면(HTML) 격리 프레임', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('CMS 배포(워크스페이스 유무 무관)·정적 배포에서 /api/html-frame 허용, 다른 /api 경로는 계속 404', () => {
    expect(HTML_FRAME_PATH).toBe(CMS_HTML_FRAME_PATH);
    vi.stubEnv('NEXT_PUBLIC_DATA_SOURCE', 'cms');
    vi.stubEnv('NEXT_PUBLIC_WORKSPACE_ENABLED', '0');
    expect(middleware(req('/api/html-frame')).status).toBe(200);
    expect(middleware(req('/api/html-frame-x')).status).toBe(404);
    vi.stubEnv('NEXT_PUBLIC_WORKSPACE_ENABLED', '1');
    expect(middleware(req('/api/html-frame')).status).toBe(200);
    vi.stubEnv('NEXT_PUBLIC_DATA_SOURCE', 'static');
    expect(middleware(req('/api/html-frame')).status).toBe(200);
  });
});
