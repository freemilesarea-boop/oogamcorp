import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { mergeMap, Observable } from 'rxjs';

/**
 * 공개 사이트 캐시 즉시 갱신 (10단계).
 * 웹(Next)은 공개 데이터를 'public-site' 태그로 캐시한다. CMS 변경이 성공하면 웹의 /api/revalidate 를 호출해 캐시를 비운다.
 * - 별도 API 서버 배포(Docker): REVALIDATE_SECRET + REVALIDATE_URL(예: http://web:3000/api/revalidate) 설정 시에만 호출
 * - 홈페이지 CMS 배포(Vercel, 같은 함수): 웹의 /api/v1 프록시가 직접 갱신하므로 설정 불필요
 * 설정이 없거나 호출이 실패해도 요청은 실패시키지 않는다 (웹은 시간 기반 갱신으로 대체).
 * 웹은 REVALIDATE_SECRET 이 있을 때만 별도 API 응답을 캐시하므로, 두 서버에 같은 값을 설정해야 한다.
 */
@Injectable()
export class SiteRevalidateService {
  private readonly logger = new Logger(SiteRevalidateService.name);

  enabled(): boolean {
    return !!(process.env.REVALIDATE_SECRET && process.env.REVALIDATE_URL);
  }

  async send(reason: string): Promise<boolean> {
    const url = process.env.REVALIDATE_URL;
    const secret = process.env.REVALIDATE_SECRET;
    if (!url || !secret) return false;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) this.logger.warn(`공개 사이트 캐시 갱신 실패: HTTP ${res.status}`);
      return res.ok;
    } catch (e) {
      this.logger.warn(`공개 사이트 캐시 갱신 호출 실패: ${(e as Error).message}`);
      return false;
    }
  }
}

/**
 * CMS 쓰기 요청(POST/PUT/PATCH/DELETE)이 성공하면 공개 사이트 캐시 갱신.
 * 응답 전에 갱신을 마쳐 "게시 응답을 받은 뒤에는 공개 화면이 이미 최신" 이 되게 한다 (실패·시간 초과 3초는 무시).
 */
@Injectable()
export class RevalidateOnWriteInterceptor implements NestInterceptor {
  constructor(private readonly revalidate: SiteRevalidateService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next.handle();
    if (!this.revalidate.enabled()) return next.handle();
    return next.handle().pipe(
      mergeMap(async (data: unknown) => {
        await this.revalidate.send(`${req.method} ${req.path}`);
        return data;
      }),
    );
  }
}
