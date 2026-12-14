import {
  Body, Controller, Delete, Get, Headers, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { CronJob } from '../monitoring/cron-job.decorator';
import { AutomationRunner } from './automation-runner.service';
import { CreateRuleDto, DryRunDto, RunQueryDto, SetEnabledDto, UpdateRuleDto } from './automations.dto';
import { AutomationsService } from './automations.service';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 자동화 크론 — 클래스 단위 권한이 적용되지 않도록 별도 컨트롤러 */
@ApiTags('Automations')
@Controller('automations')
export class AutomationsCronController {
  constructor(private readonly runner: AutomationRunner) {}

  /** Vercel Cron(15분마다): 재시도·예약 트리거·마감 임박 트리거·90일 지난 실행 기록 정리 (CRON_SECRET 필요, 미설정 배포는 404) */
  @Public()
  @CronJob('automations')
  @Get('cron')
  async runCron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.runner.runCron();
  }
}

/**
 * 업무 자동화 규칙. 열람(규칙·실행 기록)은 automations.read, 만들기·편집은 automations.manage.
 * 메서드 단위 @RequirePermissions 는 클래스 단위를 대체하므로 automations.read 를 함께 명시한다.
 */
@ApiTags('Automations')
@RequirePermissions('automations.read')
@Controller('automations')
export class AutomationsController {
  constructor(private readonly svc: AutomationsService) {}

  @Get('meta')
  meta(@CurrentUser() u: AuthContext) {
    return this.svc.meta(u);
  }

  @Get('rules')
  list(@CurrentUser() u: AuthContext) {
    return this.svc.list(u);
  }

  @RequirePermissions('automations.read', 'automations.manage')
  @Post('rules')
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateRuleDto) {
    return this.svc.create(u, dto);
  }

  @RequirePermissions('automations.read', 'automations.manage')
  @Post('dry-run')
  @HttpCode(200)
  dryRun(@CurrentUser() u: AuthContext, @Body() dto: DryRunDto) {
    return this.svc.dryRun(u, dto);
  }

  @Get('rules/:id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.get(u, id);
  }

  @RequirePermissions('automations.read', 'automations.manage')
  @Patch('rules/:id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRuleDto) {
    return this.svc.update(u, id, dto);
  }

  @RequirePermissions('automations.read', 'automations.manage')
  @Post('rules/:id/enabled')
  @HttpCode(200)
  setEnabled(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetEnabledDto) {
    return this.svc.setEnabled(u, id, dto.enabled);
  }

  @RequirePermissions('automations.read', 'automations.manage')
  @Post('rules/:id/duplicate')
  duplicate(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.duplicate(u, id);
  }

  @RequirePermissions('automations.read', 'automations.manage')
  @Post('rules/:id/webhook-secret')
  @HttpCode(200)
  rotateSecret(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.rotateSecret(u, id);
  }

  @RequirePermissions('automations.read', 'automations.manage')
  @Delete('rules/:id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(u, id);
  }

  @Get('rules/:id/runs')
  runs(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: RunQueryDto) {
    return this.svc.runs(u, id, q);
  }
}
