import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import {
  BulkUpdateReportsDto, CreateReportNoteDto, CreateTaskFromReportDto, ReportGroupsQueryDto, ReportQueryDto, ReportStatsQueryDto, UpdateReportDto,
} from './dto/integrations.dto';
import { ReportWorkflowService } from './report-workflow.service';
import { ReportsService } from './reports.service';

/** 받은 리포트 (외부 연동으로 들어온 점검·정기 보고) */
@ApiTags('Reports')
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly workflow: ReportWorkflowService,
  ) {}

  @RequirePermissions('reports.read')
  @Get()
  list(@CurrentUser() u: AuthContext, @Query() q: ReportQueryDto) {
    return this.reports.list(u, q);
  }

  @RequirePermissions('reports.read')
  @Get('sources')
  sources(@CurrentUser() u: AuthContext) {
    return this.reports.sources(u);
  }

  /** 반복 알림 묶어 보기 */
  @RequirePermissions('reports.read')
  @Get('groups')
  groups(@CurrentUser() u: AuthContext, @Query() q: ReportGroupsQueryDto) {
    return this.workflow.groups(u, q);
  }

  @RequirePermissions('reports.read')
  @Get('stats')
  stats(@CurrentUser() u: AuthContext, @Query() q: ReportStatsQueryDto) {
    return this.workflow.stats(u, q);
  }

  /** 담당자로 지정할 수 있는 사람 */
  @RequirePermissions('reports.read')
  @Get('assignees')
  assignees(@CurrentUser() u: AuthContext) {
    return this.workflow.assignees(u);
  }

  @RequirePermissions('reports.manage')
  @Post('bulk')
  bulk(@CurrentUser() u: AuthContext, @Body() dto: BulkUpdateReportsDto) {
    return this.workflow.bulk(u, dto);
  }

  @RequirePermissions('reports.read')
  @Get(':id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.get(u, id);
  }

  @RequirePermissions('reports.manage')
  @Patch(':id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateReportDto) {
    return this.workflow.update(u, id, dto);
  }

  @RequirePermissions('reports.read')
  @Get(':id/notes')
  notes(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.workflow.notes(u, id);
  }

  @RequirePermissions('reports.read')
  @Post(':id/notes')
  addNote(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateReportNoteDto) {
    return this.workflow.addNote(u, id, dto);
  }

  /** 리포트로 업무 만들기 */
  @RequirePermissions('reports.read', 'tasks.write')
  @Post(':id/task')
  createTask(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateTaskFromReportDto) {
    return this.workflow.createTask(u, id, dto);
  }

  @RequirePermissions('integrations.manage')
  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.remove(u, id);
  }
}
