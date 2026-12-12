import {
  Body, Controller, Delete, Get, Header, Headers, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Res, StreamableFile, UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, Public, RequirePermissions } from '../../common/auth/decorators';
import { loadConfig } from '../../config/configuration';
import { CronJob } from '../monitoring/cron-job.decorator';
import { AssetCronService } from './asset-cron.service';
import { AssetIoService } from './asset-io.service';
import { AssetWorkflowService } from './asset-workflow.service';
import { AssetsService } from './assets.service';
import {
  AssetQueryDto, AssignDto, ChangeStatusDto, CreateAssetDto, CreateCategoryDto, CreateMaintenanceDto, ExportQueryDto, ImportDto, LabelsQueryDto,
  OpenAssignmentsQueryDto, ReturnDto, TransferDto, UpdateAssetDto, UpdateCategoryDto,
} from './dto/assets.dto';

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 이 배포에서 자산 기능을 꺼 두었는지 (DISABLED_PERMISSION_PREFIXES 에 assets. 포함) */
const assetsDisabled = () => loadConfig().disabledPermissionPrefixes.some((d) => 'assets.'.startsWith(d));

/** 만료·점검 알림 Cron — 클래스 단위 권한(assets.read)이 적용되지 않도록 별도 컨트롤러 */
@ApiTags('Assets')
@Controller('assets')
export class AssetsCronController {
  constructor(private readonly cron: AssetCronService) {}

  /** Vercel Cron: 보증·라이선스 만료 30일·7일 전, 점검 예정 7일 전·당일 알림 (CRON_SECRET 필요, 미설정 배포는 404) */
  @Public()
  @CronJob('assets')
  @Get('cron')
  async runCron(@Headers('authorization') authz?: string) {
    const secret = loadConfig().cronSecret;
    if (!secret || assetsDisabled()) throw new NotFoundException();
    if (!authz || !safeEqual(authz, `Bearer ${secret}`)) throw new UnauthorizedException();
    return this.cron.run();
  }
}

/** 내 자산 (로그인한 모든 구성원 — 본인에게 지급된 자산만). 자산 기능이 꺼진 배포는 404 */
@ApiTags('Assets')
@Controller('assets/me')
export class MyAssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Get()
  mine(@CurrentUser() u: AuthContext) {
    if (assetsDisabled()) throw new NotFoundException();
    return this.assets.mine(u);
  }

  @Get(':id')
  mineOne(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    if (assetsDisabled()) throw new NotFoundException();
    return this.assets.mineOne(u, id);
  }
}

/**
 * 비품·자산 관리. 열람은 assets.read, 등록·지급·반납·폐기는 assets.manage.
 * 구입가·장부가액·점검 비용은 assets.cost 권한자에게만 응답에 포함된다.
 * 메서드 단위 @RequirePermissions 는 클래스 단위를 대체하므로 assets.read 를 함께 명시한다.
 */
@ApiTags('Assets')
@RequirePermissions('assets.read')
@Controller('assets')
export class AssetsController {
  constructor(
    private readonly assets: AssetsService,
    private readonly workflow: AssetWorkflowService,
    private readonly io: AssetIoService,
  ) {}

  // ───────────── 분류 ─────────────
  @Get('categories')
  categories(@CurrentUser() u: AuthContext) {
    return this.assets.categories(u);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Post('categories')
  createCategory(@CurrentUser() u: AuthContext, @Body() dto: CreateCategoryDto) {
    return this.assets.createCategory(u, dto);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Patch('categories/:id')
  updateCategory(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCategoryDto) {
    return this.assets.updateCategory(u, id, dto);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Delete('categories/:id')
  deleteCategory(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.deleteCategory(u, id);
  }

  // ───────────── 목록·통계 ─────────────
  @Get()
  list(@CurrentUser() u: AuthContext, @Query() q: AssetQueryDto) {
    return this.assets.list(u, q);
  }

  @Get('stats')
  stats(@CurrentUser() u: AuthContext) {
    return this.assets.stats(u);
  }

  @RequirePermissions('assets.read', 'assets.cost')
  @Get('depreciation')
  depreciation(@CurrentUser() u: AuthContext) {
    return this.assets.depreciation(u);
  }

  /** 목록과 같은 필터로 CSV·XLSX (구입가·장부가액 열은 assets.cost 권한자만) */
  @Get('export')
  async export(@CurrentUser() u: AuthContext, @Query() q: ExportQueryDto, @Res({ passthrough: true }) res: Response) {
    const file = await this.io.export(u, q);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="oogam-assets.${q.format === 'xlsx' ? 'xlsx' : 'csv'}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    res.setHeader('Cache-Control', 'no-store');
    return typeof file.body === 'string' ? file.body : new StreamableFile(file.body);
  }

  @Get('labels')
  labels(@CurrentUser() u: AuthContext, @Query() q: LabelsQueryDto) {
    return this.assets.labels(u, q);
  }

  /** 직원의 반납되지 않은 자산 (직원 상세·퇴사 체크리스트) */
  @Get('assignments/open')
  openAssignments(@CurrentUser() u: AuthContext, @Query() q: OpenAssignmentsQueryDto) {
    return this.assets.openAssignments(u, q.userId);
  }

  // ───────────── 가져오기 ─────────────
  @RequirePermissions('assets.read', 'assets.manage')
  @Get('import/template')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', `attachment; filename="oogam-assets-template.csv"; filename*=UTF-8''${encodeURIComponent('자산 가져오기 양식.csv')}`)
  @Header('Cache-Control', 'no-store')
  importTemplate() {
    return this.io.template();
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Post('import/preview')
  @HttpCode(200)
  importPreview(@CurrentUser() u: AuthContext, @Body() dto: ImportDto) {
    return this.io.preview(u, dto.csv);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Post('import/commit')
  importCommit(@CurrentUser() u: AuthContext, @Body() dto: ImportDto) {
    return this.io.commit(u, dto.csv);
  }

  // ───────────── 자산 ─────────────
  @RequirePermissions('assets.read', 'assets.manage')
  @Post()
  create(@CurrentUser() u: AuthContext, @Body() dto: CreateAssetDto) {
    return this.assets.create(u, dto);
  }

  @Get(':id')
  get(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.get(u, id);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Patch(':id')
  update(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAssetDto) {
    return this.assets.update(u, id, dto);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.remove(u, id);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Post(':id/assign')
  @HttpCode(200)
  assign(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AssignDto) {
    return this.workflow.assign(u, id, dto);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Post(':id/return')
  @HttpCode(200)
  return(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReturnDto) {
    return this.workflow.return(u, id, dto);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Post(':id/transfer')
  @HttpCode(200)
  transfer(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TransferDto) {
    return this.workflow.transfer(u, id, dto);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Post(':id/status')
  @HttpCode(200)
  changeStatus(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ChangeStatusDto) {
    return this.workflow.changeStatus(u, id, dto);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Post(':id/maintenance')
  addMaintenance(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateMaintenanceDto) {
    return this.workflow.addMaintenance(u, id, dto);
  }

  @RequirePermissions('assets.read', 'assets.manage')
  @Delete(':id/maintenance/:maintenanceId')
  removeMaintenance(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Param('maintenanceId', ParseUUIDPipe) maintenanceId: string) {
    return this.workflow.removeMaintenance(u, id, maintenanceId);
  }
}
