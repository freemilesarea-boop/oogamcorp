import {
  Body, Controller, Delete, Get, Headers, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, StreamableFile, UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { toCsv } from '../crm/crm-utils';
import { CronJob } from '../monitoring/cron-job.decorator';
import { CreatePollDto, CreateSurveyDto, ExportQueryDto, PollQueryDto, SubmitResponseDto, SurveyQueryDto, UpdateSurveyDto } from './surveys.dto';
import { SurveysCronService } from './surveys-cron.service';
import { SurveysService } from './surveys.service';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 설문 크론 — 클래스 단위 권한이 적용되지 않도록 별도 컨트롤러 */
@ApiTags('Surveys')
@Controller('surveys')
export class SurveysCronController {
  constructor(private readonly cron: SurveysCronService) {}

  /** Vercel Cron(매시간): 자동 마감·예약 시작 알림·마감 24시간 전 미응답자 알림 (CRON_SECRET 필요, 미설정 배포는 404) */
  @Public()
  @CronJob('surveys')
  @Get('cron')
  async runCron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.cron.run();
  }
}

/**
 * 사내 설문·투표. 열람·응답은 surveys.read (대상자만), 만들기는 surveys.create, 관리는 작성자·OWNER·EXECUTIVE.
 * 메서드 단위 @RequirePermissions 는 클래스 단위를 대체하므로 surveys.read 를 함께 명시한다.
 */
@ApiTags('Surveys')
@RequirePermissions('surveys.read')
@Controller('surveys')
export class SurveysController {
  constructor(private readonly surveys: SurveysService) {}

  @Get()
  list(@CurrentUser() u: AuthContext, @Query() q: SurveyQueryDto) {
    return this.surveys.list(u, q);
  }

  @Get('polls')
  polls(@CurrentUser() u: AuthContext, @Query() q: PollQueryDto) {
    return this.surveys.pollsFor(u, q.announcementId);
  }

  @RequirePermissions('surveys.read', 'surveys.create')
  @Post('polls')
  createPoll(@CurrentUser() u: AuthContext, @Body() dto: CreatePollDto) {
    return this.surveys.createPoll(u, dto);
  }

  @RequirePermissions('surveys.read', 'surveys.create')
  @Post()
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateSurveyDto) {
    return this.surveys.create(u, dto);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.surveys.get(u, id);
  }

  @Patch(':id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateSurveyDto) {
    return this.surveys.update(u, id, dto);
  }

  @Post(':id/publish')
  @HttpCode(200)
  publish(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.surveys.publish(u, id);
  }

  @Post(':id/close')
  @HttpCode(200)
  close(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.surveys.close(u, id);
  }

  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.surveys.remove(u, id);
  }

  @Post(':id/responses')
  @HttpCode(200)
  submit(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SubmitResponseDto) {
    return this.surveys.submit(u, id, dto);
  }

  @Put(':id/responses/me')
  editResponse(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SubmitResponseDto) {
    return this.surveys.editResponse(u, id, dto);
  }

  @Get(':id/results')
  results(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.surveys.results(u, id);
  }

  /** 내보내기: 실명=응답자별 행, 익명=답변만(순서 섞음·시각 없음). 익명은 응답 3명 이상일 때만 */
  @Get(':id/export')
  async export(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: ExportQueryDto, @Res({ passthrough: true }) res: Response) {
    const data = await this.surveys.exportRows(u, id);
    const base = `survey-${id.slice(0, 8)}`;
    res.setHeader('Cache-Control', 'no-store');
    if (q.format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      wb.creator = 'OOGAM';
      const ws = wb.addWorksheet(data.anonymity === 'ANONYMOUS' ? '응답(익명)' : '응답', { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.addRow(data.header).font = { bold: true };
      for (const r of data.rows) ws.addRow(r);
      ws.columns.forEach((c) => { c.width = 24; });
      res.setHeader('Content-Type', XLSX_MIME);
      res.setHeader('Content-Disposition', `attachment; filename="${base}.xlsx"`);
      return new StreamableFile(Buffer.from(await wb.xlsx.writeBuffer()));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`);
    return toCsv(data.header, data.rows);
  }
}
