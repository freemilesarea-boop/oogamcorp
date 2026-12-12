import { Body, Controller, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res, UnauthorizedException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { CronJob } from '../monitoring/cron-job.decorator';
import { BookingsService } from './bookings.service';
import { ReservationsCronService } from './reservations-cron.service';
import {
  BookingRangeQueryDto, CancelBookingDto, CreateBookingDto, CreateResourceDto, DecideBookingDto, MyBookingsQueryDto, ResourceListQueryDto, UpdateBookingDto, UpdateResourceDto,
} from './reservations.dto';
import { ReservationResourcesService } from './resources.service';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 예약 크론 — 클래스 단위 권한(reservations.read)이 적용되지 않도록 별도 컨트롤러 */
@ApiTags('Reservations')
@Controller('reservations')
export class ReservationsCronController {
  constructor(private readonly cron: ReservationsCronService) {}

  /** Vercel Cron (15분마다): 시작 15분 전 알림 + 반복 예약 회차 이어 만들기 (CRON_SECRET 필요, 미설정 배포는 404) */
  @Public()
  // 실행 결과를 시스템 상태(cron_runs)에 기록
  @CronJob('reservations')
  @Get('cron')
  async runCron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.cron.run();
  }
}

/**
 * 회의실·장비 예약. 조회·예약은 reservations.read (모든 역할), 자원 관리는 reservations.manage.
 * 승인은 자원별 승인자, 취소는 예약자(시작 전) 또는 관리자(사유 필수).
 */
@ApiTags('Reservations')
@RequirePermissions('reservations.read')
@Controller('reservations')
export class ReservationsController {
  constructor(
    private readonly resources: ReservationResourcesService,
    private readonly bookings: BookingsService,
  ) {}

  // ───────────── 자원 ─────────────
  @Get('resources')
  listResources(@CurrentUser() u: AuthContext, @Query() q: ResourceListQueryDto) {
    return this.resources.list(u, q.inactive === 'true');
  }

  @Get('resources/:id')
  getResource(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.resources.get(u, id);
  }

  @RequirePermissions('reservations.read', 'reservations.manage')
  @Post('resources')
  createResource(@CurrentUser() u: AuthContext, @Body() dto: CreateResourceDto) {
    return this.resources.create(u, dto);
  }

  @RequirePermissions('reservations.read', 'reservations.manage')
  @Patch('resources/:id')
  updateResource(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateResourceDto) {
    return this.resources.update(u, id, dto);
  }

  @Get('resources/:id/photo')
  async photo(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { mime, size, stream } = await this.resources.photo(u, id);
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', String(size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    stream.pipe(res);
  }

  // ───────────── 예약 ─────────────
  @Get('bookings')
  range(@CurrentUser() u: AuthContext, @Query() q: BookingRangeQueryDto) {
    return this.bookings.range(u, q);
  }

  @Get('bookings/mine')
  mine(@CurrentUser() u: AuthContext, @Query() q: MyBookingsQueryDto) {
    return this.bookings.mine(u, q);
  }

  @Get('bookings/approvals')
  approvals(@CurrentUser() u: AuthContext) {
    return this.bookings.approvals(u);
  }

  @Get('bookings/:id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.bookings.get(u, id);
  }

  @Post('bookings')
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateBookingDto) {
    return this.bookings.create(u, dto);
  }

  @Patch('bookings/:id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBookingDto) {
    return this.bookings.update(u, id, dto);
  }

  @Post('bookings/:id/cancel')
  cancel(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelBookingDto) {
    return this.bookings.cancel(u, id, dto);
  }

  @Post('bookings/:id/approve')
  approve(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideBookingDto) {
    return this.bookings.decide(u, id, dto, true);
  }

  @Post('bookings/:id/reject')
  reject(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideBookingDto) {
    return this.bookings.decide(u, id, dto, false);
  }
}
