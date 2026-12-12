import { CallHandler, ExecutionContext, HttpException, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { catchError, Observable, tap, throwError } from 'rxjs';
import type { AuthedRequest } from '../../common/auth/auth.types';
import { prismaHttpStatus } from '../../common/filters/prisma-exception.filter';
import { CRON_JOB_KEY, type CronJobMeta } from './cron-job.decorator';
import { MonitoringService } from './monitoring.service';
import { describeError } from './monitoring.util';

/** 예외 → 최종 응답 상태 (Nest 기본 필터·PrismaExceptionFilter 와 같은 기준) */
export function statusOf(err: unknown): number {
  if (err instanceof HttpException) return err.getStatus();
  if (err instanceof Prisma.PrismaClientKnownRequestError) return prismaHttpStatus(err.code);
  return 500;
}

/** 라우트 템플릿 (예: /api/v1/crm/clients/:id). 원시 URL 은 쓰지 않는다 */
export function routeTemplate(req: { route?: { path?: unknown }; baseUrl?: string; path?: string }): string {
  const p = req.route?.path;
  if (typeof p === 'string') return `${req.baseUrl ?? ''}${p}`;
  return '(unmatched)';
}

/**
 * 전역 모니터링 인터셉터.
 * - 처리 시간이 SLOW_REQUEST_MS 이상이거나 5xx 인 요청을 request_metrics 에 집계
 * - 5xx·처리되지 않은 예외는 error_events/error_groups 에 기록 (본문·쿠키·인증 헤더는 저장하지 않음)
 * - @CronJob 엔드포인트는 실행 결과를 cron_runs 에 기록
 * 기록은 모두 응답을 기다리게 하지 않으며 실패해도 요청에 영향이 없다.
 */
@Injectable()
export class MonitoringInterceptor implements NestInterceptor {
  constructor(
    private readonly monitor: MonitoringService,
    private readonly reflector: Reflector,
  ) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest<AuthedRequest & { id?: unknown }>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const cron = this.reflector.get<CronJobMeta | undefined>(CRON_JOB_KEY, ctx.getHandler());
    const started = Date.now();
    const startedAt = new Date(started);
    const route = routeTemplate(req);
    const skipMetrics = route.startsWith('/api/v1/health');

    return next.handle().pipe(
      tap(() => {
        try {
          const ms = Date.now() - started;
          if (!skipMetrics) this.monitor.recordRequest(route, req.method, ms, res.statusCode);
          if (cron) {
            this.monitor.recordCron(cron.key, 'SUCCESS', startedAt, ms);
            if (cron.retention) this.monitor.runInBackground(() => this.monitor.cleanupRetention());
          }
        } catch {
          /* 기록 실패 무시 */
        }
      }),
      catchError((err: unknown) => {
        try {
          const ms = Date.now() - started;
          const status = statusOf(err);
          if (!skipMetrics) this.monitor.recordRequest(route, req.method, ms, status);
          // CRON_SECRET 미설정(404)·인증 실패(401)는 실행으로 보지 않는다
          const cronRan = cron && status !== 401 && status !== 404;
          if (status >= 500) {
            const d = describeError(err);
            this.monitor.captureError({
              source: cronRan ? 'CRON' : 'API',
              level: 'error',
              message: d.name !== 'Error' && !d.message.startsWith(d.name) ? `${d.name}: ${d.message}` : d.message,
              stack: d.stack,
              route,
              method: req.method,
              statusCode: status,
              organizationId: req.auth?.organizationId ?? null,
              userId: req.auth?.userId ?? null,
              requestId: typeof req.id === 'string' ? req.id : (req.header('x-vercel-id') ?? req.header('x-request-id') ?? null),
              userAgent: req.header('user-agent') ?? null,
            });
          }
          if (cronRan) this.monitor.recordCron(cron.key, 'FAILED', startedAt, ms, describeError(err).message);
        } catch {
          /* 기록 실패 무시 */
        }
        return throwError(() => err);
      }),
    );
  }
}
