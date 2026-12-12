import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { ChecklistsService } from './checklists.service';
import { ChecklistQueryDto, CreateTemplateDto, StartChecklistDto, ToggleItemDto, UpdateTemplateDto } from './hr.dto';

/** 입사·퇴사 체크리스트 */
@ApiTags('HR')
@Controller('hr/checklists')
export class ChecklistsController {
  constructor(private readonly checklists: ChecklistsService) {}

  @RequirePermissions('employees.manage')
  @Get('templates')
  templates(@CurrentUser() u: AuthContext) {
    return this.checklists.templates(u);
  }

  @RequirePermissions('employees.manage')
  @Post('templates')
  createTemplate(@CurrentUser() u: AuthContext, @Body() dto: CreateTemplateDto) {
    return this.checklists.createTemplate(u, dto);
  }

  @RequirePermissions('employees.manage')
  @Patch('templates/:id')
  updateTemplate(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTemplateDto) {
    return this.checklists.updateTemplate(u, id, dto);
  }

  @RequirePermissions('employees.manage')
  @Delete('templates/:id')
  deleteTemplate(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.checklists.deleteTemplate(u, id);
  }

  @RequirePermissions('employees.manage')
  @Get()
  list(@CurrentUser() u: AuthContext, @Query() q: ChecklistQueryDto) {
    return this.checklists.list(u, q);
  }

  @RequirePermissions('employees.manage')
  @Post()
  start(@CurrentUser() u: AuthContext, @Body() dto: StartChecklistDto) {
    return this.checklists.start(u, dto);
  }

  /** 담당자 또는 employees.manage */
  @Post('items/:itemId/toggle')
  @HttpCode(200)
  toggle(@CurrentUser() u: AuthContext, @Param('itemId', ParseUUIDPipe) itemId: string, @Body() dto: ToggleItemDto) {
    return this.checklists.toggle(u, itemId, dto.done);
  }

  /** employees.manage, 대상 직원, 담당자 */
  @Get(':id')
  detail(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.checklists.detail(u, id);
  }

  @RequirePermissions('employees.manage')
  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.checklists.remove(u, id);
  }
}

/** 내 체크리스트·할 일 */
@ApiTags('HR')
@Controller('hr/me')
export class MyChecklistsController {
  constructor(private readonly checklists: ChecklistsService) {}

  @Get('checklist-items')
  items(@CurrentUser() u: AuthContext) {
    return this.checklists.myItems(u);
  }

  @Get('checklist-items/count')
  count(@CurrentUser() u: AuthContext) {
    return this.checklists.myItemCount(u);
  }

  @Get('checklists')
  mine(@CurrentUser() u: AuthContext) {
    return this.checklists.mine(u);
  }
}
