import type { NextConfig } from 'next';
import { join } from 'node:path';

// Vercel 배포 기본값: 홈페이지 CMS 모드(공개 사이트 + /admin CMS, 사내 업무 시스템은 404).
// 미리보기(PREVIEW 띠·검색 차단)는 Preview 배포에만 — 운영(Production) 배포는 정식 사이트로 연다.
// DB 장애 시 공개 페이지는 정적 콘텐츠로 자동 대체된다. 정적 전용으로 되돌리려면 NEXT_PUBLIC_DATA_SOURCE=static 설정 후 재배포.
// (값을 명시하면 그 값이 우선. Docker 배포는 VERCEL 이 없어 영향 없음)
if (process.env.VERCEL) {
  process.env.NEXT_PUBLIC_DATA_SOURCE ||= 'cms';
  process.env.NEXT_PUBLIC_SITE_MODE ||= process.env.VERCEL_ENV === 'production' ? 'production' : 'preview';
}

const apiUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

/**
 * CMS 업로드 이미지 저장소(Supabase Storage 공개 버킷) 호스트 — next/image 최적화(AVIF/WebP·리사이즈) 허용 대상.
 * 비밀값이 아닌 SUPABASE_URL 의 호스트만 쓴다. 그 밖의 외부 이미지 URL 은 최적화 없이 그대로 표시한다(열린 이미지 프록시 방지).
 */
function cmsImageHosts(): string[] {
  const hosts = new Set<string>();
  for (const v of [process.env.SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.CMS_IMAGE_HOSTS]) {
    for (const part of (v ?? '').split(',')) {
      const t = part.trim();
      if (!t) continue;
      try {
        hosts.add(new URL(t.includes('://') ? t : `https://${t}`).hostname);
      } catch {
        /* 잘못된 값은 무시 */
      }
    }
  }
  return [...hosts];
}
const imageHosts = cmsImageHosts();

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const nextConfig: NextConfig = {
  output: 'standalone',
  // 병렬 작업/검수용 별도 빌드 디렉터리 지원
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactStrictMode: true,
  poweredByHeader: false,
  transpilePackages: ['@oogam/shared'],
  // CMS 모드 백엔드(NestJS·Prisma·argon2·sharp)는 번들하지 않고 런타임에 require (파일 추적으로 배포에 포함).
  // 워크스페이스 패키지는 serverExternalPackages 로 제외되지 않으므로 webpack externals 로 지정한다.
  webpack(config, { isServer }) {
    if (isServer) {
      const prev = config.externals ?? [];
      config.externals = [
        ...(Array.isArray(prev) ? prev : [prev]),
        ({ request }: { request?: string }, cb: (err?: Error | null, result?: string) => void) =>
          request === '@oogam/api/serverless' ? cb(null, 'commonjs @oogam/api/serverless') : cb(),
      ];
    }
    return config;
  },
  outputFileTracingIncludes: {
    '/**/*': ['../../node_modules/.pnpm/@prisma+client@*/node_modules/.prisma/client/**/*'],
  },
  outputFileTracingRoot: join(__dirname, '../../'),
  // 빌드 시점 값을 클라이언트·서버 번들에 함께 넣어 next/image 최적화 대상 판단이 설정과 일치하게 한다
  env: { CMS_IMAGE_HOSTS: imageHosts.join(',') },
  images: {
    formats: ['image/avif', 'image/webp'],
    deviceSizes: [640, 828, 1080, 1280, 1600, 1920, 2560],
    imageSizes: [64, 128, 256, 384],
    // 업로드 키는 매번 새 UUID 라 내용이 바뀌지 않는다
    minimumCacheTTL: 60 * 60 * 24 * 30,
    remotePatterns: imageHosts.map((hostname) => ({ protocol: 'https' as const, hostname, pathname: '/storage/v1/object/public/**' })),
    // 로컬 저장소 드라이버(개발·테스트)의 공개 이미지 경로
    localPatterns: [{ pathname: '/api/v1/public/media/**', search: '' }],
  },
  async rewrites() {
    // 정적 사이트 모드(백엔드 없음)에서는 API 프록시를 만들지 않는다 (요청은 미들웨어가 503 으로 차단)
    if (process.env.NEXT_PUBLIC_DATA_SOURCE === 'static' || process.env.NEXT_PUBLIC_DATA_SOURCE === 'cms') return [];
    // 브라우저는 항상 동일 출처(/api/v1)로 호출 → 쿠키가 1st-party 로 유지된다
    return [{ source: '/api/v1/:path*', destination: `${apiUrl}/api/v1/:path*` }];
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // 서비스 워커는 항상 최신본을 받도록 캐시하지 않는다
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }, { key: 'Service-Worker-Allowed', value: '/admin' }] },
      { source: '/manifest.webmanifest', headers: [{ key: 'Content-Type', value: 'application/manifest+json' }, { key: 'Cache-Control', value: 'public, max-age=3600' }] },
    ];
  },
};

export default nextConfig;
