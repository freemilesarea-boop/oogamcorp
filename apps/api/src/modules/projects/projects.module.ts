import { Module } from '@nestjs/common';
import { ProjectAccessService } from './project-access.service';
import { ProjectsController } from './projects.controller';
import { ProjectsRepository } from './projects.repository';
import { ProjectsService } from './projects.service';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';

@Module({
  // TemplatesController 는 /projects/:id 보다 먼저 등록되어야 한다
  controllers: [TemplatesController, ProjectsController, TasksController],
  providers: [ProjectsRepository, ProjectsService, TasksService, ProjectAccessService, TemplatesService],
  exports: [ProjectAccessService, TasksService, ProjectsService],
})
export class ProjectsModule {}
