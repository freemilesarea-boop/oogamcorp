import { Controller, Get, Headers, NotFoundException, Query, Res, StreamableFile, UnauthorizedException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { CronJob } from '../monitoring/cron-job.decorator';
import { BusinessReportsCronService } from './business-reports-cron.service';
import { BusinessReportsExportService } from './business-reports-export.service';
import { BusinessReportsService } from './business-reports.service';
import { BusinessReportQueryDto } from './dto/business-report.dto';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 월간 경영 요약 Cron — 클래스 단위 권한(finance.read)이 적용되지 않도록 별도 컨트롤러 */
@ApiTags('Finance')
@Controller('finance/reports')
export class BusinessReportsCronController {
  constructor(private readonly cron: BusinessReportsCronService) {}

  /** Vercel Cron: 매월 1~3일(한국 날짜) 지난달 경영 요약 알림 (CRON_SECRET 필요, 미설정 배포는 404) */
  @Public()
  // 실행 결과를 시스템 상태(cron_runs)에 기록
  @CronJob('finance.reports')
  @Get('cron')
  async runCron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.cron.run();
  }
}

/**
 * 경영 리포트 (finance.read). 인건비 구역은 payroll.manage, 계약 금액은 crm.contracts.amount 가 있을 때만 포함된다.
 */
@ApiTags('Finance')
@RequirePermissions('finance.read')
@Controller('finance/reports')
export class BusinessReportsController {
  constructor(
    private readonly reports: BusinessReportsService,
    private readonly exports: BusinessReportsExportService,
  ) {}

  @Get('business')
  report(@CurrentUser() u: AuthContext, @Query() q: BusinessReportQueryDto) {
    return this.reports.report(u, q);
  }

  /** 경영 리포트 엑셀 (섹션마다 시트 하나, 화면과 같은 권한 가림) */
  @Get('business/export')
  async export(@CurrentUser() u: AuthContext, @Query() q: BusinessReportQueryDto, @Res({ passthrough: true }) res: Response) {
    const file = await this.exports.export(u, q);
    res.setHeader('Content-Type', XLSX_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(file.buffer);
  }
}
