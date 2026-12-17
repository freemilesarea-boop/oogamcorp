import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions, SkipCsrf } from '../../common/auth/decorators';
import { reqMeta } from '../../common/utils/request';
import { CreateTokenDto, InboundReportDto } from './dto/integrations.dto';
import { IntegrationTokensService } from './integration-tokens.service';
import { ReportsService } from './reports.service';
import { RevenueIngestDto } from '../finance/dto/revenue.dto';
import { RevenueService } from '../finance/revenue.service';

/** Authorization: Bearer oog_... 또는 X-Oogam-Token: oog_... */
function tokenFrom(req: Request): string | undefined {
  const header = req.header('x-oogam-token');
  if (header) return header;
  const m = /^Bearer\s+(\S+)$/i.exec(req.header('authorization') ?? '');
  return m?.[1];
}

/**
 * 외부 연동 API.
 * - POST /integrations/reports: 세션 없이 연동 토큰으로 인증 (예: Claude 루틴이 점검 결과를 보냄)
 * - POST /integrations/revenue: 서비스 결제를 총 매출로 보냄 (예: 247streams)
 * - 토큰 관리: integrations.manage (기본: 대표)
 */
@ApiTags('Integrations')
@Controller('integrations')
export class IntegrationsController {
  constructor(
    private readonly tokens: IntegrationTokensService,
    private readonly reports: ReportsService,
    private readonly revenue: RevenueService,
  ) {}

  /** 리포트 수신. 새로 만들면 201, 24시간 안에 같은 dedupeKey 가 있으면 200 + duplicate:true */
  @Public()
  @SkipCsrf()
  @Post('reports')
  async receive(@Req() req: Request, @Body() dto: InboundReportDto, @Res({ passthrough: true }) res: Response) {
    const token = await this.tokens.authenticate(tokenFrom(req));
    const result = await this.reports.receive(token, dto, reqMeta(req));
    res.status(result.duplicate ? 200 : 201);
    return result;
  }

  /**
   * 서비스 매출 받기 (총 매출). 토큰의 기본 출처가 매출을 보내는 서비스(예: 247streams)여야 한다.
   * 같은 externalId 는 덮어쓰므로 취소·환불도 같은 결제를 다시 보내면 된다. 한 번에 500건까지.
   */
  @Public()
  @SkipCsrf()
  @Post('revenue')
  async receiveRevenue(@Req() req: Request, @Body() dto: RevenueIngestDto) {
    const token = await this.tokens.authenticate(tokenFrom(req));
    return this.revenue.ingest(token, dto);
  }

  @RequirePermissions('integrations.manage')
  @Get('tokens')
  list(@CurrentUser() u: AuthContext) {
    return this.tokens.list(u);
  }

  /** 응답의 token 원문은 이때 한 번만 보여 준다 */
  @RequirePermissions('integrations.manage')
  @Post('tokens')
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateTokenDto) {
    return this.tokens.create(u, dto);
  }

  @RequirePermissions('integrations.manage')
  @Delete('tokens/:id')
  revoke(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.tokens.revoke(u, id);
  }
}
