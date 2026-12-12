import {
  Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, Header, HttpCode, Injectable, Param, ParseUUIDPipe, Patch, PayloadTooLargeException, Post, Query, Req, UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthContext, AuthedRequest } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions, SkipCsrf } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { ClientErrorDto, ErrorGroupQueryDto, PeriodQueryDto, UpdateErrorGroupDto } from './dto/monitoring.dto';
import { MonitoringAdminService } from './monitoring-admin.service';
import { MonitoringService, monitoringEnabled } from './monitoring.service';
import { cleanPath, scrub } from './monitoring.util';

/** 브라우저 오류 보고 본문 최대 크기 */
export const CLIENT_ERROR_MAX_BYTES = 16 * 1024;

/**
 * 브라우저 오류 보고 전용 가드 (본문 파싱·검증 전에 실행):
 * 같은 출처(Origin 필수, 호스트 일치 또는 WEB_ORIGINS) 요청만, 본문 16KB 이하만 받는다.
 */
@Injectable()
export class ClientErrorGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const len = Number(req.header('content-length') ?? 0);
    if (!Number.isFinite(len) || len > CLIENT_ERROR_MAX_BYTES) throw new PayloadTooLargeException('보고 내용이 너무 큽니다.');
    const fetchSite = req.header('sec-fetch-site');
    if (fetchSite && fetchSite !== 'same-origin') throw new ForbiddenException('같은 출처의 요청만 허용됩니다.');
    const origin = req.header('origin');
    if (!origin) throw new ForbiddenException('같은 출처의 요청만 허용됩니다.');
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      throw new ForbiddenException('잘못된 Origin');
    }
    const host = req.header('x-forwarded-host') ?? req.header('host');
    if (originHost !== host && !loadConfig().webOrigins.includes(origin)) throw new ForbiddenException('같은 출처의 요청만 허용됩니다.');
    return true;
  }
}

/** 브라우저 오류 수집 (공개 — 로그인 세션이 있으면 사용자 정보를 함께 남긴다) */
@ApiTags('Monitoring')
@Controller('monitoring')
export class MonitoringPublicController {
  constructor(private readonly monitor: MonitoringService) {}

  @Public()
  @SkipCsrf()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @UseGuards(ClientErrorGuard)
  @Post('client-errors')
  @HttpCode(204)
  clientError(@Req() req: AuthedRequest, @Body() dto: ClientErrorDto): void {
    if (!monitoringEnabled()) return;
    this.monitor.captureError({
      source: 'WEB',
      level: 'error',
      message: scrub(dto.message),
      stack: dto.stack ? scrub(dto.stack) : null,
      route: cleanPath(dto.route),
      method: null,
      statusCode: null,
      organizationId: req.auth?.organizationId ?? null,
      userId: req.auth?.userId ?? null,
      requestId: req.header('x-vercel-id') ?? null,
      userAgent: req.header('user-agent') ?? null,
    });
  }
}

/** 시스템 상태 (오류·느린 요청·크론) — 대표·경영진 (system.monitor) */
@ApiTags('Monitoring')
@RequirePermissions('system.monitor')
@Controller('monitoring')
export class MonitoringController {
  constructor(private readonly admin: MonitoringAdminService) {}

  @Get('summary')
  @Header('Cache-Control', 'no-store')
  summary() {
    return this.admin.summary();
  }

  @Get('errors')
  @Header('Cache-Control', 'no-store')
  errors(@Query() q: ErrorGroupQueryDto) {
    return this.admin.listGroups(q);
  }

  @Get('errors/:id')
  @Header('Cache-Control', 'no-store')
  error(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.groupDetail(id);
  }

  @Patch('errors/:id')
  setStatus(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateErrorGroupDto) {
    return this.admin.setStatus(u, id, dto.status);
  }

  @Get('slow-routes')
  @Header('Cache-Control', 'no-store')
  slowRoutes(@Query() q: PeriodQueryDto) {
    return this.admin.slowRoutes(q.period ?? '24h');
  }

  @Get('crons')
  @Header('Cache-Control', 'no-store')
  crons() {
    return this.admin.crons();
  }
}
