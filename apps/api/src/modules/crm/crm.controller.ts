import { Body, Controller, Delete, Get, Header, Headers, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UnauthorizedException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { ClientsService } from './clients.service';
import { ContractsService } from './contracts.service';
import { CrmCronService } from './crm-cron.service';
import {
  ActivityQueryDto, ClientOptionsQueryDto, ClientQueryDto, ContractQueryDto, CreateActivityDto, CreateClientDto, CreateContactDto, CreateContractDto,
  UpdateClientDto, UpdateContactDto, UpdateContractDto,
} from './dto/crm.dto';
import { CronJob } from '../monitoring/cron-job.decorator';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 계약 갱신 Cron — 클래스 단위 권한(crm.read)이 적용되지 않도록 별도 컨트롤러 */
@ApiTags('CRM')
@Controller('crm')
export class CrmCronController {
  constructor(private readonly cron: CrmCronService) {}

  /** Vercel Cron: 계약 만료 처리·자동 갱신·만료 예정 알림 (CRON_SECRET 필요, 미설정 배포는 404) */
  @Public()
  // 실행 결과를 시스템 상태(cron_runs)에 기록
  @CronJob('crm')
  @Get('cron')
  async runCron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.cron.run();
  }
}

/**
 * 거래처·계약 관리 (CRM). 열람은 crm.read, 등록·수정·삭제는 crm.write.
 * 계약 금액은 crm.contracts.amount 권한자에게만 응답에 포함된다.
 * 메서드 단위 @RequirePermissions 는 클래스 단위를 대체하므로 crm.read 를 함께 명시한다.
 */
@ApiTags('CRM')
@RequirePermissions('crm.read')
@Controller('crm')
export class CrmController {
  constructor(
    private readonly clients: ClientsService,
    private readonly contracts: ContractsService,
  ) {}

  // ───────────── 거래처 ─────────────
  @Get('clients')
  listClients(@CurrentUser() u: AuthContext, @Query() q: ClientQueryDto) {
    return this.clients.list(u, q);
  }

  @Get('clients/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', `attachment; filename="oogam-clients.csv"; filename*=UTF-8''${encodeURIComponent('거래처.csv')}`)
  @Header('Cache-Control', 'no-store')
  exportClients(@CurrentUser() u: AuthContext, @Query() q: ClientQueryDto) {
    return this.clients.exportCsv(u, q);
  }

  @Get('clients/options')
  clientOptions(@CurrentUser() u: AuthContext, @Query() q: ClientOptionsQueryDto) {
    return this.clients.options(u, q);
  }

  @Get('business-units')
  businessUnits(@CurrentUser() u: AuthContext) {
    return this.clients.businessUnits(u);
  }

  @Get('clients/tags')
  clientTags(@CurrentUser() u: AuthContext) {
    return this.clients.tags(u);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Post('clients')
  createClient(@CurrentUser() u: AuthContext, @Body() dto: CreateClientDto) {
    return this.clients.create(u, dto);
  }

  @Get('clients/:id')
  getClient(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.clients.get(u, id);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Patch('clients/:id')
  updateClient(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateClientDto) {
    return this.clients.update(u, id, dto);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Delete('clients/:id')
  removeClient(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.clients.remove(u, id);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Post('clients/:id/restore')
  restoreClient(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.clients.restore(u, id);
  }

  // ───────────── 담당자 연락처 ─────────────
  @RequirePermissions('crm.read', 'crm.write')
  @Post('clients/:id/contacts')
  addContact(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateContactDto) {
    return this.clients.addContact(u, id, dto);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Patch('clients/:id/contacts/:contactId')
  updateContact(
    @CurrentUser() u: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('contactId', ParseUUIDPipe) contactId: string,
    @Body() dto: UpdateContactDto,
  ) {
    return this.clients.updateContact(u, id, contactId, dto);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Delete('clients/:id/contacts/:contactId')
  removeContact(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) contactId: string) {
    return this.clients.removeContact(u, id, contactId);
  }

  // ───────────── 응대 기록 ─────────────
  @Get('clients/:id/activities')
  listActivities(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Query() q: ActivityQueryDto) {
    return this.clients.listActivities(u, id, q);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Post('clients/:id/activities')
  addActivity(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateActivityDto) {
    return this.clients.addActivity(u, id, dto);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Delete('clients/:id/activities/:activityId')
  removeActivity(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('activityId', ParseUUIDPipe) activityId: string) {
    return this.clients.removeActivity(u, id, activityId);
  }

  // ───────────── 계약 ─────────────
  @Get('contracts')
  listContracts(@CurrentUser() u: AuthContext, @Query() q: ContractQueryDto) {
    return this.contracts.list(u, q);
  }

  @Get('contracts/export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', `attachment; filename="oogam-contracts.csv"; filename*=UTF-8''${encodeURIComponent('계약.csv')}`)
  @Header('Cache-Control', 'no-store')
  exportContracts(@CurrentUser() u: AuthContext, @Query() q: ContractQueryDto) {
    return this.contracts.exportCsv(u, q);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Post('contracts')
  createContract(@CurrentUser() u: AuthContext, @Body() dto: CreateContractDto) {
    return this.contracts.create(u, dto);
  }

  @Get('contracts/:id')
  getContract(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.contracts.get(u, id);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Patch('contracts/:id')
  updateContract(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateContractDto) {
    return this.contracts.update(u, id, dto);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Delete('contracts/:id')
  removeContract(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.contracts.remove(u, id);
  }

  @RequirePermissions('crm.read', 'crm.write')
  @Post('contracts/:id/restore')
  restoreContract(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.contracts.restore(u, id);
  }
}
