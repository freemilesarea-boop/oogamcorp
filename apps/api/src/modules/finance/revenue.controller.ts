import { Controller, Get, Headers, NotFoundException, Post, Query, UnauthorizedException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { CronJob } from '../monitoring/cron-job.decorator';
import { RevenueEntriesQueryDto, RevenueQueryDto } from './dto/revenue.dto';
import { RevenueService } from './revenue.service';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 총 매출 동기화 Cron — 클래스 단위 권한(finance.read)이 적용되지 않도록 별도 컨트롤러 */
@ApiTags('Finance')
@Controller('finance/revenue')
export class RevenueCronController {
  constructor(private readonly revenue: RevenueService) {}

  /** Vercel Cron(10분마다): 각 서비스 DB 의 결제를 읽어 온다 (CRON_SECRET 필요, 미설정 배포는 404) */
  @Public()
  @CronJob('finance.revenue')
  @Get('cron')
  async runCron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.revenue.runCron();
  }
}

/** 총 매출 (finance.read): srr.kr·듣다·스튜디오보다 등 서비스 결제를 한곳에 모아 본다 */
@ApiTags('Finance')
@RequirePermissions('finance.read')
@Controller('finance/revenue')
export class RevenueController {
  constructor(private readonly revenue: RevenueService) {}

  @Get()
  summary(@CurrentUser() u: AuthContext, @Query() q: RevenueQueryDto) {
    return this.revenue.summary(u, q);
  }

  @Get('entries')
  entries(@CurrentUser() u: AuthContext, @Query() q: RevenueEntriesQueryDto) {
    return this.revenue.entries(u, q);
  }

  /** 지금 바로 다시 읽어 오기 */
  @RequirePermissions('finance.read', 'finance.write')
  @Post('sync')
  sync(@CurrentUser() u: AuthContext) {
    return this.revenue.syncNow(u);
  }
}
