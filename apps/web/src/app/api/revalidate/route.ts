import { revalidatePublicSite, safeEqual } from '@/lib/public-cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * 공개 사이트 캐시 즉시 갱신 (별도 API 서버 배포용). API 가 CMS 변경 후 Bearer REVALIDATE_SECRET 으로 호출한다.
 * REVALIDATE_SECRET 이 없으면 존재하지 않는 경로처럼 404 (웹은 시간 기반 갱신만 사용).
 * 홈페이지 CMS 배포는 /api/v1 프록시가 같은 함수 안에서 직접 갱신하므로 이 경로가 필요 없다(미들웨어에서 404).
 */
export async function POST(req: Request): Promise<Response> {
  const secret = process.env.REVALIDATE_SECRET;
  const noStore = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
  if (!secret) return Response.json({ statusCode: 404, message: 'Not Found' }, { status: 404, headers: noStore });
  const header = req.headers.get('authorization') ?? '';
  const given = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!given || !safeEqual(given, secret)) return Response.json({ statusCode: 401, message: 'Unauthorized' }, { status: 401, headers: noStore });
  const ok = revalidatePublicSite();
  return Response.json({ revalidated: ok, at: new Date().toISOString() }, { status: ok ? 200 : 500, headers: noStore });
}
