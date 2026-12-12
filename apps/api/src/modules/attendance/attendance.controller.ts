import {
  Body, Controller, Delete, Get, Header, Headers, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, Res, StreamableFile, UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { clientIp } from '../../common/utils/request';
import { loadConfig } from '../../config/configuration';
import { kstDate } from './attendance-rules';
import {
  AdjustLeaveDto, ClockDto, CloseMonthDto, CreateCorrectionDto, CreateLeaveDto, DayQueryDto, DecideDto, DesignateDto, ExportQueryDto, MonthQueryDto,
  PromotionPlanDto, ReopenMonthDto, RunPromotionDto, SetBalanceDto, StatusQueryDto, UpdatePolicyDto, YearQueryDto,
} from './attendance.dto';
import { AttendanceCloseService } from './attendance-close.service';
import { AttendanceService } from './attendance.service';
import { LeavePromotionService } from './leave-promotion.service';
import { LeaveService } from './leave.service';
import { PayrollExportService, XLSX_MIME } from './payroll-export.service';
import { CronJob } from '../monitoring/cron-job.decorator';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const thisYear = () => Number(kstDate(new Date()).slice(0, 4));

@ApiTags('Attendance')
@RequirePermissions('attendance.use')
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly att: AttendanceService,
    private readonly leave: LeaveService,
    private readonly closes: AttendanceCloseService,
    private readonly promotion: LeavePromotionService,
    private readonly payroll: PayrollExportService,
  ) {}

  // ── 출퇴근 ──
  @Get('today')
  today(@CurrentUser() u: AuthContext) {
    return this.att.today(u);
  }

  @Post('clock-in')
  @HttpCode(200)
  clockIn(@CurrentUser() u: AuthContext, @Req() req: Request, @Body() dto: ClockDto) {
    return this.att.clockIn(u, clientIp(req), dto.note);
  }

  @Post('clock-out')
  @HttpCode(200)
  clockOut(@CurrentUser() u: AuthContext, @Req() req: Request, @Body() dto: ClockDto) {
    return this.att.clockOut(u, clientIp(req), dto.note);
  }

  @Get('month')
  month(@CurrentUser() u: AuthContext, @Query() q: MonthQueryDto) {
    return this.att.month(u, q.month, q.userId);
  }

  @Get('team/board')
  board(@CurrentUser() u: AuthContext, @Query() q: DayQueryDto) {
    return this.att.board(u, q.date);
  }

  @Get('team/month')
  teamMonth(@CurrentUser() u: AuthContext, @Query() q: MonthQueryDto) {
    return this.att.teamMonth(u, q.month);
  }

  @Get('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async export(@CurrentUser() u: AuthContext, @Query() q: ExportQueryDto, @Res({ passthrough: true }) res: Response) {
    const csv = await this.att.exportCsv(u, q.month);
    res.setHeader('Content-Disposition', `attachment; filename="attendance-${q.month}.csv"`);
    return csv;
  }

  /** 급여용 엑셀 (근태 관리자 전용, 감사 기록). 미마감 달은 시트 이름에 '(미마감)' */
  @Get('export/payroll')
  @Header('Cache-Control', 'no-store')
  async exportPayroll(@CurrentUser() u: AuthContext, @Query() q: ExportQueryDto, @Res({ passthrough: true }) res: Response) {
    const { buffer, filename } = await this.payroll.build(u, q.month);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return new StreamableFile(buffer);
  }

  // ── 월말 마감 ──
  @Get('close')
  closeStatus(@CurrentUser() u: AuthContext, @Query() q: CloseMonthDto) {
    return this.closes.status(u.organizationId, q.month);
  }

  @Post('close')
  @HttpCode(200)
  closeMonth(@CurrentUser() u: AuthContext, @Body() dto: CloseMonthDto) {
    return this.closes.close(u, dto.month);
  }

  @Post('close/reopen')
  @HttpCode(200)
  reopenMonth(@CurrentUser() u: AuthContext, @Body() dto: ReopenMonthDto) {
    return this.closes.reopen(u, dto.month, dto.reason);
  }

  // ── 근무 정책 ──
  @Get('policy')
  policy(@CurrentUser() u: AuthContext) {
    return this.att.getPolicy(u);
  }

  @Put('policy')
  updatePolicy(@CurrentUser() u: AuthContext, @Body() dto: UpdatePolicyDto) {
    return this.att.updatePolicy(u, dto);
  }

  // ── 출퇴근 정정 ──
  @Get('corrections')
  corrections(@CurrentUser() u: AuthContext, @Query() q: StatusQueryDto) {
    return this.att.listCorrections(u, { ...q, mine: q.view !== 'team' && q.view !== 'approvals' && q.view !== 'all' });
  }

  @Post('corrections')
  createCorrection(@CurrentUser() u: AuthContext, @Body() dto: CreateCorrectionDto) {
    return this.att.createCorrection(u, dto);
  }

  @Post('corrections/:id/decide')
  @HttpCode(200)
  decideCorrection(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    return this.att.decideCorrection(u, id, dto);
  }

  @Delete('corrections/:id')
  cancelCorrection(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.att.cancelCorrection(u, id);
  }

  // ── 휴가 ──
  @Get('leave/balance')
  balance(@CurrentUser() u: AuthContext, @Query() q: StatusQueryDto) {
    return this.leave.balance(u, q.userId ?? u.userId, q.year ?? thisYear());
  }

  @Get('leave/ledger')
  ledger(@CurrentUser() u: AuthContext, @Query() q: StatusQueryDto) {
    return this.leave.ledger(u, q.userId ?? u.userId, q.year ?? thisYear());
  }

  @Get('leave/overview')
  overview(@CurrentUser() u: AuthContext, @Query() q: StatusQueryDto) {
    return this.leave.overview(u, q.year ?? thisYear());
  }

  @Get('leave/requests')
  requests(@CurrentUser() u: AuthContext, @Query() q: StatusQueryDto) {
    const v = q.view === 'approvals' || q.view === 'all' || q.view === 'team' ? (q.view === 'approvals' ? 'approvals' : 'all') : 'mine';
    return this.leave.list(u, v, q);
  }

  @Post('leave/requests')
  createLeave(@CurrentUser() u: AuthContext, @Body() dto: CreateLeaveDto) {
    return this.leave.create(u, dto);
  }

  @Post('leave/requests/:id/decide')
  @HttpCode(200)
  decideLeave(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    return this.leave.decide(u, id, dto);
  }

  @Post('leave/requests/:id/cancel')
  @HttpCode(200)
  cancelLeave(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.leave.cancel(u, id);
  }

  @Post('leave/adjust')
  @HttpCode(200)
  adjust(@CurrentUser() u: AuthContext, @Body() dto: AdjustLeaveDto) {
    return this.leave.adjust(u, dto);
  }

  @Post('leave/set-balance')
  @HttpCode(200)
  setBalance(@CurrentUser() u: AuthContext, @Body() dto: SetBalanceDto) {
    return this.leave.setBalance(u, dto);
  }

  // ── 연차 사용 촉진 (근로기준법 제61조) ──
  @Get('leave/promotion/mine')
  promotionMine(@CurrentUser() u: AuthContext, @Query() q: YearQueryDto) {
    return this.promotion.mine(u, q.year ?? thisYear());
  }

  @Post('leave/promotion/plan')
  submitPlan(@CurrentUser() u: AuthContext, @Body() dto: PromotionPlanDto) {
    return this.promotion.submitPlan(u, dto);
  }

  @Get('leave/promotion')
  promotionOverview(@CurrentUser() u: AuthContext, @Query() q: YearQueryDto) {
    return this.promotion.overview(u, q.year ?? thisYear());
  }

  @Post('leave/promotion/run')
  @HttpCode(200)
  runPromotion(@CurrentUser() u: AuthContext, @Body() dto: RunPromotionDto) {
    return this.promotion.runManual(u, dto.round);
  }

  @Post('leave/promotion/designate')
  designate(@CurrentUser() u: AuthContext, @Body() dto: DesignateDto) {
    return this.promotion.designate(u, dto);
  }

  @Get('leave/promotion/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async exportPromotion(@CurrentUser() u: AuthContext, @Query() q: YearQueryDto, @Res({ passthrough: true }) res: Response) {
    const year = q.year ?? thisYear();
    const csv = await this.promotion.exportCsv(u, year);
    res.setHeader('Content-Disposition', `attachment; filename="leave-promotion-${year}.csv"`);
    return csv;
  }

  /** Vercel Cron: 월차·연차 자동 부여 + 연차 사용 촉진 통보 (CRON_SECRET 필요) */
  @Public()
  // 실행 결과를 시스템 상태(cron_runs)에 기록
  @CronJob('attendance')
  @Get('cron')
  async cron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    const accrual = await this.leave.runAccrual();
    const promotion = await this.promotion.runDue();
    return { ...accrual, promotion };
  }
}
