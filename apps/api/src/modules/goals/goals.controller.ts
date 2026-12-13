import { Body, Controller, Delete, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UnauthorizedException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { CronJob } from '../monitoring/cron-job.decorator';
import { GoalsReminderService } from './goals-reminder.service';
import {
  CheckInDto, CopyCycleDto, CreateCycleDto, CreateKeyResultDto, CreateLinkDto, CreateObjectiveDto, ObjectiveQueryDto, TreeQueryDto, UpdateCycleDto,
  UpdateKeyResultDto, UpdateObjectiveDto,
} from './goals.dto';
import { GoalsService } from './goals.service';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 주간 체크인 알림 Cron — 클래스 단위 권한(goals.read)이 적용되지 않도록 별도 컨트롤러 */
@ApiTags('Goals')
@Controller('goals')
export class GoalsCronController {
  constructor(private readonly reminders: GoalsReminderService) {}

  /** Vercel Cron: 매주 월요일 09:10 KST, 7일 넘게 체크인 없는 KR 담당자에게 알림 (CRON_SECRET 필요, 미설정 배포는 404) */
  @Public()
  // 실행 결과를 시스템 상태(cron_runs)에 기록
  @CronJob('goals.reminders')
  @Get('cron')
  async cron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.reminders.run();
  }
}

/**
 * 목표·성과 관리(OKR). 열람은 goals.read (모든 역할), 주기·회사 목표 관리는 goals.manage.
 * 세부 규칙(공개 범위·편집 권한)은 goals-access.ts 참고.
 */
@ApiTags('Goals')
@RequirePermissions('goals.read')
@Controller('goals')
export class GoalsController {
  constructor(private readonly goals: GoalsService) {}

  // ── 주기 ──
  @Get('cycles')
  cycles(@CurrentUser() u: AuthContext) {
    return this.goals.listCycles(u);
  }

  @Post('cycles')
  @RequirePermissions('goals.read', 'goals.manage')
  createCycle(@CurrentUser() u: AuthContext, @Body() dto: CreateCycleDto) {
    return this.goals.createCycle(u, dto);
  }

  @Patch('cycles/:id')
  @RequirePermissions('goals.read', 'goals.manage')
  updateCycle(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCycleDto) {
    return this.goals.updateCycle(u, id, dto);
  }

  /** 다음 분기로 복사 (마감된 주기의 미완료 목표·KR) */
  @Post('cycles/:id/copy')
  copy(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CopyCycleDto) {
    return this.goals.copyCycle(u, id, dto);
  }

  // ── 목표 ──
  @Get('objectives')
  objectives(@CurrentUser() u: AuthContext, @Query() q: ObjectiveQueryDto) {
    return this.goals.listObjectives(u, q);
  }

  @Get('tree')
  tree(@CurrentUser() u: AuthContext, @Query() q: TreeQueryDto) {
    return this.goals.tree(u, q.cycleId);
  }

  @Get('summary')
  summary(@CurrentUser() u: AuthContext) {
    return this.goals.mySummary(u);
  }

  @Get('objectives/:id')
  detail(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.goals.detail(u, id);
  }

  @Post('objectives')
  createObjective(@CurrentUser() u: AuthContext, @Body() dto: CreateObjectiveDto) {
    return this.goals.createObjective(u, dto);
  }

  @Patch('objectives/:id')
  updateObjective(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateObjectiveDto) {
    return this.goals.updateObjective(u, id, dto);
  }

  @Delete('objectives/:id')
  deleteObjective(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.goals.deleteObjective(u, id);
  }

  // ── 핵심 결과 ──
  @Post('objectives/:id/key-results')
  createKeyResult(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateKeyResultDto) {
    return this.goals.createKeyResult(u, id, dto);
  }

  @Patch('key-results/:id')
  updateKeyResult(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateKeyResultDto) {
    return this.goals.updateKeyResult(u, id, dto);
  }

  @Delete('key-results/:id')
  deleteKeyResult(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.goals.deleteKeyResult(u, id);
  }

  @Get('key-results/:id/check-ins')
  checkIns(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.goals.checkIns(u, id);
  }

  @Post('key-results/:id/check-ins')
  checkIn(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CheckInDto) {
    return this.goals.checkIn(u, id, dto);
  }

  @Post('key-results/:id/links')
  addLink(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateLinkDto) {
    return this.goals.addLink(u, id, dto);
  }

  @Delete('key-results/:id/links/:linkId')
  removeLink(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('linkId', ParseUUIDPipe) linkId: string) {
    return this.goals.removeLink(u, id, linkId);
  }
}
