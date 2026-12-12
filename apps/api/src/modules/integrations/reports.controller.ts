import { Controller, Delete, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { ReportQueryDto } from './dto/integrations.dto';
import { ReportsService } from './reports.service';

/** 받은 리포트 (외부 연동으로 들어온 점검·정기 보고) */
@ApiTags('Reports')
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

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

  @RequirePermissions('reports.read')
  @Get(':id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.get(u, id);
  }

  @RequirePermissions('integrations.manage')
  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.reports.remove(u, id);
  }
}
