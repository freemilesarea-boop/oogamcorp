import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { CreateWorkReportDto, UpdateWorkReportDto, WorkReportCommentDto, WorkReportQueryDto } from './work-reports.dto';
import { WorkReportsService } from './work-reports.service';

@ApiTags('WorkReports')
@Controller('work-reports')
export class WorkReportsController {
  constructor(private readonly reports: WorkReportsService) {}

  /** 내 보고는 workreports.write, 전체 보기는 서비스에서 workreports.read_all 확인 */
  @RequirePermissions('workspace.access')
  @Get()
  list(@CurrentUser() u: AuthContext, @Query() q: WorkReportQueryDto) {
    return this.reports.list(u, q);
  }

  @RequirePermissions('workreports.write')
  @Post()
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateWorkReportDto) {
    return this.reports.create(u, dto);
  }

  @RequirePermissions('workspace.access')
  @Get(':id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.get(u, id);
  }

  @RequirePermissions('workreports.write')
  @Put(':id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateWorkReportDto) {
    return this.reports.update(u, id, dto);
  }

  @RequirePermissions('workreports.write')
  @Post(':id/submit')
  @HttpCode(200)
  submit(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.submit(u, id);
  }

  @RequirePermissions('workreports.write')
  @Post(':id/unsubmit')
  @HttpCode(200)
  unsubmit(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.unsubmit(u, id);
  }

  @RequirePermissions('workreports.write')
  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.remove(u, id);
  }

  @RequirePermissions('workspace.access')
  @Post(':id/comments')
  comment(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WorkReportCommentDto) {
    return this.reports.addComment(u, id, dto);
  }

  @RequirePermissions('workspace.access')
  @Delete(':id/comments/:commentId')
  removeComment(
    @CurrentUser() u: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('commentId', ParseUUIDPipe) commentId: string,
  ) {
    return this.reports.removeComment(u, id, commentId);
  }
}
