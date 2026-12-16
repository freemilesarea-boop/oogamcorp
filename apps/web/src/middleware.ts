import { NextResponse, type NextRequest } from 'next/server';
import { EMBED_FRAME_HOSTS } from './features/docs/extensions/embed-providers';

/**
 * 1) 모든 페이지에 요청별 nonce 기반 Content-Security-Policy 적용 (공개 사이트 + 관리자)
 * 2) 관리자 영역: 세션 쿠키가 없으면 로그인으로 리다이렉트 (UX 용, 실제 인증·권한은 API 가 강제)
 */
export function buildCsp(nonce: string, opts: { dev: boolean; collabUrl?: string; realtimeUrl?: string; https?: boolean; storageUrl?: string }) {
  const connect = ["'self'"];
  // 파일 직접 업로드·서명 다운로드(동영상·PDF 미리보기)용 스토리지 출처 (https 만)
  const storage = storageOrigin(opts.storageUrl);
  // 메신저 실시간 신호(Supabase Realtime 웹소켓) — 내용 없는 '새 소식' 신호만 오간다
  if (opts.realtimeUrl) {
    try {
      const u = new URL(opts.realtimeUrl);
      if (u.protocol === 'https:') connect.push(`wss://${u.host}`);
    } catch {
      /* 잘못된 설정은 무시 */
    }
  }
  if (opts.collabUrl) {
    try {
      const u = new URL(opts.collabUrl);
      connect.push(`${u.protocol}//${u.host}`);
    } catch {
      /* 잘못된 설정은 무시 */
    }
  }
  if (storage) connect.push(storage);
  if (opts.dev) connect.push('ws:', 'wss:');
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    // strict-dynamic: nonce 가 부여된 Next.js 런타임이 로드하는 청크만 실행 허용
    'script-src': ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(opts.dev ? ["'unsafe-eval'"] : [])],
    // Tailwind/Radix/Tiptap 의 인라인 style 속성 때문에 스타일은 unsafe-inline 허용 (스크립트 실행 불가, 위험도 낮음)
    'style-src': ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
    'img-src': ["'self'", 'data:', 'blob:', 'https:'],
    'font-src': ["'self'", 'data:', 'https://cdn.jsdelivr.net'],
    'connect-src': connect,
    'media-src': ["'self'", 'blob:', ...(storage ? [storage] : [])],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    // PDF 블록(같은 출처·스토리지 서명 URL) + 문서 임베드 블록(YouTube·Vimeo·Google 지도·Figma·Loom)의 정확한 호스트만 허용
    'frame-src': ["'self'", ...(storage ? [storage] : []), ...EMBED_FRAME_HOSTS],
    'worker-src': ["'self'", 'blob:'],
    'manifest-src': ["'self'"],
  };
  const parts = Object.entries(directives).map(([k, v]) => `${k} ${v.join(' ')}`);
  // HTTPS 로 서비스될 때만 (HTTP 스테이징에서 하위 리소스가 https 로 강제 전환되어 깨지는 것 방지)
  if (opts.https) parts.push('upgrade-insecure-requests');
  return parts.join('; ');
}

/** 스토리지 출처: https 이고 경로 없는 origin 만 허용 */
export function storageOrigin(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

/** 파일 스토리지 공개 출처 — STORAGE_PUBLIC_ORIGIN 우선, supabase 드라이버는 SUPABASE_URL */
function storageUrlFromEnv(): string | undefined {
  if (process.env.STORAGE_PUBLIC_ORIGIN) return process.env.STORAGE_PUBLIC_ORIGIN;
  if (process.env.STORAGE_DRIVER === 'supabase') return process.env.SUPABASE_URL;
  return undefined;
}

/** 상수 시간 문자열 비교 (Edge 런타임) */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * 선택적 사이트 접근 비밀번호 (SITE_ACCESS_PASSWORD, 서버 환경변수 — Git 에 저장하지 않음).
 * 설정된 경우 모든 요청에 HTTP Basic 인증을 요구한다. 사용자명은 무엇이든 허용.
 */
function accessDenied(req: NextRequest): NextResponse | null {
  const expected = process.env.SITE_ACCESS_PASSWORD;
  if (!expected) return null;
  const header = req.headers.get('authorization') ?? '';
  if (header.startsWith('Basic ')) {
    try {
      const decoded = atob(header.slice(6));
      const password = decoded.slice(decoded.indexOf(':') + 1);
      if (safeEqual(password, expected)) return null;
    } catch {
      /* 잘못된 헤더 */
    }
  }
  return new NextResponse('인증이 필요합니다.', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="OOGAM Preview", charset="UTF-8"', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' },
  });
}

const NOT_FOUND_HEADERS = { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' };

/** CMS 모드에서 허용하는 관리자 화면 / API (그 외 사내 업무 시스템은 404) */
const CMS_ADMIN_PATHS = [
  /^\/admin\/login(\/|$)/, /^\/admin\/mfa(\/|$)/, /^\/admin\/cms(\/|$)/, /^\/admin\/preview(\/|$)/,
  // 1회용 초대 링크로 관리자 비밀번호 최초 설정 (토큰은 DB 에 해시만 저장, 2시간 만료·1회 사용)
  /^\/admin\/accept-invite\/?$/,
  // 내 계정(비밀번호·MFA·세션)과 알림만 — 역할·권한·감사 로그 등 나머지 설정은 제외
  /^\/admin\/settings\/?$/, /^\/admin\/notifications\/?$/,
  // 10단계: 시스템 상태(오류·성능 모니터링) — 핵심 관리 화면이라 모든 CMS 배포에서 연다 (API 가 system.monitor 강제)
  /^\/admin\/system\/?$/,
];
const CMS_API_PATHS = [
  /^\/api\/v1\/auth(\/|$)/, /^\/api\/v1\/cms(\/|$)/, /^\/api\/v1\/public(\/|$)/, /^\/api\/v1\/notifications(\/|$)/,
  // 10단계: 브라우저 오류 수집(공개·같은 출처만) + 시스템 상태 API(system.monitor)
  /^\/api\/v1\/monitoring(\/|$)/,
];

/**
 * 오감 워크스페이스(NEXT_PUBLIC_WORKSPACE_ENABLED=1): 사내 협업 화면·API 를 추가로 연다.
 * 재무·전자결재는 이 배포에 모듈 자체가 없으므로 계속 404 (아래 목록에 없음).
 */
const WORKSPACE_ADMIN_PATHS = [
  /^\/admin\/?$/, /^\/admin\/(messenger|my-tasks|projects|docs|databases|calendar|announcements|files|employees|teams|search|notifications|reports)(\/|$)/,
  /^\/admin\/settings\/(permissions|audit-logs|integrations)\/?$/,
  // 11단계: 목표·성과 관리(OKR)
  /^\/admin\/goals(\/|$)/,
  /^\/admin\/work-reports(\/|$)/,
  /^\/admin\/meetings(\/|$)/,
  // 11단계: 회의실·장비 예약
  /^\/admin\/reservations(\/|$)/,
  // 11단계: 사내 설문·투표
  /^\/admin\/surveys(\/|$)/,
  // 12단계: 업무 자동화 규칙
  /^\/admin\/automations(\/|$)/,
];
const WORKSPACE_API_PATHS = [
  /^\/api\/v1\/(announcements|audit-logs|calendar|comments|dashboard|databases|departments|directory|documents|employees|files|integrations|messenger|projects|reports|search|settings|tasks|workspaces)(\/|$)/,
  /^\/api\/v1\/goals(\/|$)/,
  /^\/api\/v1\/work-reports(\/|$)/,
  /^\/api\/v1\/meeting-notes(\/|$)/,
  // 11단계: 회의실·장비 예약
  /^\/api\/v1\/reservations(\/|$)/,
  // 11단계: 사내 설문·투표 (크론 /api/v1/surveys/cron 포함)
  /^\/api\/v1\/surveys(\/|$)/,
  // 12단계: 업무 자동화 규칙 (크론 /api/v1/automations/cron 포함)
  /^\/api\/v1\/automations(\/|$)/,
  // 13단계: 문서 공개 웹 공유(인증 없음 — 토큰·만료·비밀번호·요청 제한은 API 가 강제)
  /^\/api\/v1\/share(\/|$)/,
  // 13단계: 문서 웹 북마크 링크 미리보기
  /^\/api\/v1\/link-preview(\/|$)/,
];
/** 13단계: 문서 공개 웹 공유 화면 (/s/<토큰>) — 문서 기능이 있는 배포에서만 */
const SHARE_PAGE = /^\/s(\/|$)/;
const isSharePath = (p: string) => SHARE_PAGE.test(p) || /^\/api\/v1\/share(\/|$)/.test(p);
/** 전자결재·재무·근태 (NEXT_PUBLIC_BACKOFFICE_ENABLED=1, 워크스페이스가 켜진 배포에서만) */
const BACKOFFICE_ADMIN_PATHS = [/^\/admin\/(approvals|finance|attendance|leave)(\/|$)/, /^\/admin\/crm(\/|$)/, /^\/admin\/(hr|me)(\/|$)/, /^\/admin\/assets(\/|$)/, /^\/admin\/reviews(\/|$)/];
const BACKOFFICE_API_PATHS = [/^\/api\/v1\/(approvals|finance|attendance)(\/|$)/, /^\/api\/v1\/crm(\/|$)/, /^\/api\/v1\/hr(\/|$)/, /^\/api\/v1\/assets(\/|$)/, /^\/api\/v1\/reviews(\/|$)/];
const backofficeEnabled = () => workspaceEnabled() && process.env.NEXT_PUBLIC_BACKOFFICE_ENABLED === '1';
const workspaceEnabled = () => process.env.NEXT_PUBLIC_DATA_SOURCE === 'cms' && process.env.NEXT_PUBLIC_WORKSPACE_ENABLED === '1';

/** @oogam/shared CMS_HTML_FRAME_PATH 와 같아야 한다 (미들웨어 번들을 가볍게 유지하려고 문자열로 둔다) */
export const HTML_FRAME_PATH = '/api/html-frame';

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const isAdmin = pathname === '/admin' || pathname.startsWith('/admin/');

  // 외부 연동 리포트 수신은 자체 연동 토큰으로 인증한다 (사이트 접근 비밀번호의 Basic 인증과 겹치지 않게 제외)
  // 공개 사이트 캐시 갱신(/api/revalidate)도 자체 Bearer 비밀값(REVALIDATE_SECRET)으로 인증한다
  // 공개 웹 공유(/s/…)는 문서 편집자가 외부 공개를 명시적으로 켠 페이지라 사이트 접근 비밀번호를 묻지 않는다
  const denied = pathname === '/api/v1/integrations/reports' || pathname === '/api/revalidate' || isSharePath(pathname) ? null : accessDenied(req);
  if (denied) return denied;

  // 홈페이지 '직접 만든 화면(HTML)' 블록용 격리 프레임: 백엔드 없이 정적으로 응답하고 자체 CSP(sandbox)를 붙인다
  if (pathname === HTML_FRAME_PATH) return NextResponse.next();

  // 백엔드 미연결 배포: 관리자·내부 API 는 서버에서 차단 (메뉴 숨김이 아닌 요청 자체 거부)
  if (process.env.NEXT_PUBLIC_DATA_SOURCE === 'static') {
    if (isAdmin || SHARE_PAGE.test(pathname)) {
      return new NextResponse('Not Found', { status: 404, headers: NOT_FOUND_HEADERS });
    }
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { statusCode: 503, message: '이 배포에는 백엔드가 연결되어 있지 않습니다.' },
        { status: 503, headers: { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' } },
      );
    }
  }
  // 홈페이지 CMS 배포: 홈페이지 CMS 와 인증만 허용 (사내 업무 시스템 화면·API 는 요청 자체를 거부)
  if (process.env.NEXT_PUBLIC_DATA_SOURCE === 'cms') {
    if (pathname.startsWith('/api/')) {
      if (CMS_API_PATHS.some((r) => r.test(pathname))) return NextResponse.next();
      if (workspaceEnabled() && WORKSPACE_API_PATHS.some((r) => r.test(pathname))) return NextResponse.next();
      if (backofficeEnabled() && BACKOFFICE_API_PATHS.some((r) => r.test(pathname))) return NextResponse.next();
      return NextResponse.json({ statusCode: 404, message: 'Not Found' }, { status: 404, headers: { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' } });
    }
    // 문서 기능(워크스페이스)이 없는 CMS 배포에는 공개 공유 화면도 없다
    if (SHARE_PAGE.test(pathname) && !workspaceEnabled()) {
      return new NextResponse('Not Found', { status: 404, headers: NOT_FOUND_HEADERS });
    }
    if ((pathname === '/admin' || pathname === '/admin/') && !workspaceEnabled()) {
      const url = req.nextUrl.clone();
      url.pathname = '/admin/cms';
      url.search = '';
      return NextResponse.redirect(url);
    }
    if (isAdmin && !CMS_ADMIN_PATHS.some((r) => r.test(pathname)) && !(workspaceEnabled() && WORKSPACE_ADMIN_PATHS.some((r) => r.test(pathname))) && !(backofficeEnabled() && BACKOFFICE_ADMIN_PATHS.some((r) => r.test(pathname)))) {
      return new NextResponse('Not Found', { status: 404, headers: NOT_FOUND_HEADERS });
    }
  }
  // 백엔드 연결 배포: API 요청은 그대로 통과 (API 자체 보안 헤더 사용)
  if (pathname.startsWith('/api/')) return NextResponse.next();

  if (isAdmin) {
    const open = pathname.startsWith('/admin/login') || pathname.startsWith('/admin/accept-invite') || pathname.startsWith('/admin/mfa');
    const hasSession = req.cookies.has('oogam_session') || req.cookies.has('__Host-oogam_session');
    if (!open && !hasSession) {
      const url = req.nextUrl.clone();
      url.pathname = '/admin/login';
      url.search = `?next=${encodeURIComponent(pathname + search)}`;
      return NextResponse.redirect(url);
    }
  }

  const nonce = btoa(crypto.randomUUID());
  const https = req.headers.get('x-forwarded-proto') === 'https' || req.nextUrl.protocol === 'https:';
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV !== 'production', collabUrl: process.env.NEXT_PUBLIC_COLLAB_URL, realtimeUrl: workspaceEnabled() ? process.env.SUPABASE_URL : undefined, https, storageUrl: storageUrlFromEnv() });
  const headers = new Headers(req.headers);
  headers.set('x-nonce', nonce);
  headers.set('Content-Security-Policy', csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('Content-Security-Policy', csp);
  // Preview 빌드는 모든 페이지 색인 금지 (robots.txt·meta 와 함께 3중 적용)
  if (isAdmin || process.env.NEXT_PUBLIC_SITE_MODE === 'preview') res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  if (isAdmin) {
    res.headers.set('Cache-Control', 'no-store');
  }
  // 공개 공유 페이지: 항상 색인 금지, 토큰이 든 주소가 외부 링크의 Referer 로 새지 않게, 캐시 금지(공개 중지 즉시 반영)
  if (SHARE_PAGE.test(pathname)) {
    res.headers.set('X-Robots-Tag', 'noindex, nofollow');
    res.headers.set('Referrer-Policy', 'no-referrer');
    res.headers.set('Cache-Control', 'no-store');
  }
  return res;
}

export const config = {
  matcher: [
    // 정적 자산·API·이미지 최적화 경로 제외 (prefetch 요청 제외)
    {
      source: '/((?!_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
