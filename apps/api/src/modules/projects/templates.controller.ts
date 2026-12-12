import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AuthContext } from '../../common/auth/auth.types';
import { CurrentUser, RequirePermissions } from '../../common/auth/decorators';
import { ApplyTaskTemplateDto, CreateProjectFromTemplateDto, SaveTemplateDto, TemplateQueryDto } from './dto/template.dto';
import { TemplatesService } from './templates.service';

/**
 * 업무·프로젝트 템플릿 (조직 공용).
 * 경로가 /projects/:id 와 겹치므로 모듈에서 ProjectsController 보다 먼저 등록한다.
 */
@ApiTags('Projects')
@RequirePermissions('projects.read')
@Controller('projects/templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  list(@CurrentUser() u: AuthContext, @Query() q: TemplateQueryDto) {
    return this.templates.list(u, q);
  }

  @RequirePermissions('projects.read', 'projects.write')
  @Post('from-task/:taskId')
  fromTask(@CurrentUser() u: AuthContext, @Param('taskId', ParseUUIDPipe) taskId: string, @Body() dto: SaveTemplateDto) {
    return this.templates.saveFromTask(u, taskId, dto);
  }

  @RequirePermissions('projects.read', 'projects.write')
  @Post('from-project/:projectId')
  fromProject(@CurrentUser() u: AuthContext, @Param('projectId', ParseUUIDPipe) projectId: string, @Body() dto: SaveTemplateDto) {
    return this.templates.saveFromProject(u, projectId, dto);
  }

  /** 업무 템플릿 → 프로젝트 안에 업무 생성 */
  @RequirePermissions('projects.read', 'tasks.write')
  @Post(':id/apply')
  apply(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ApplyTaskTemplateDto) {
    return this.templates.applyTask(u, id, dto);
  }

  /** 프로젝트 템플릿 → 새 프로젝트 */
  @RequirePermissions('projects.read', 'projects.write')
  @Post(':id/create-project')
  createProject(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateProjectFromTemplateDto) {
    return this.templates.createProject(u, id, dto);
  }

  @RequirePermissions('projects.read', 'projects.write')
  @Delete(':id')
  remove(@CurrentUser() u: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.templates.remove(u, id);
  }
}
