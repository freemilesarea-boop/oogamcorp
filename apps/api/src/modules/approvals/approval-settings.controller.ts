import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { ApprovalSettingsService } from './approval-settings.service';
import {
  CreateRuleDto, CreateTemplateDto, MatchRuleQueryDto, TemplateQueryDto, UpdateRuleDto, UpdateTemplateDto,
} from './dto/approval-settings.dto';

/**
 * 결재 양식·전결 규정 API.
 * - 양식 목록(활성)·규정 미리보기: 결재 작성 권한(approvals.request)
 * - 양식·규정 등록/수정/중지: approvals.manage
 * 경로는 두 단계(/approvals/settings/...)라 /approvals/:id 와 겹치지 않는다.
 */
@ApiTags('Approvals')
@Controller('approvals/settings')
export class ApprovalSettingsController {
  constructor(private readonly settings: ApprovalSettingsService) {}

  @RequirePermissions('approvals.request')
  @Get('templates')
  templates(@CurrentUser() u: AuthContext, @Query() q: TemplateQueryDto) {
    return this.settings.listTemplates(u, q);
  }

  @RequirePermissions('approvals.manage')
  @Post('templates')
  createTemplate(@CurrentUser() u: AuthContext, @Body() dto: CreateTemplateDto) {
    return this.settings.createTemplate(u, dto);
  }

  @RequirePermissions('approvals.manage')
  @Patch('templates/:id')
  updateTemplate(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTemplateDto) {
    return this.settings.updateTemplate(u, id, dto);
  }

  /** 한 번도 쓰이지 않은 양식만 삭제. 사용된 양식은 409 (사용 중지로 숨김) */
  @RequirePermissions('approvals.manage')
  @Delete('templates/:id')
  removeTemplate(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.settings.removeTemplate(u, id);
  }

  @RequirePermissions('approvals.manage')
  @Get('rules')
  rules(@CurrentUser() u: AuthContext) {
    return this.settings.listRules(u);
  }

  @RequirePermissions('approvals.manage')
  @Post('rules')
  createRule(@CurrentUser() u: AuthContext, @Body() dto: CreateRuleDto) {
    return this.settings.createRule(u, dto);
  }

  @RequirePermissions('approvals.manage')
  @Patch('rules/:id')
  updateRule(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRuleDto) {
    return this.settings.updateRule(u, id, dto);
  }

  @RequirePermissions('approvals.manage')
  @Delete('rules/:id')
  removeRule(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.settings.removeRule(u, id);
  }

  /** 결재 작성 화면: 종류·금액에 맞는 전결 규정과 결재선 */
  @RequirePermissions('approvals.request')
  @Get('match')
  match(@CurrentUser() u: AuthContext, @Query() q: MatchRuleQueryDto) {
    return this.settings.preview(u, q.type, q.amount);
  }
}
