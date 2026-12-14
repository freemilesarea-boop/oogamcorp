import { Module } from '@nestjs/common';
import { CalendarModule } from '../calendar/calendar.module';
import { CommentsModule } from '../comments/comments.module';
import { MessengerModule } from '../messenger/messenger.controller';
import { ProjectsModule } from '../projects/projects.module';
import { AutomationActionsService } from './automation-actions.service';
import { AUTOMATION_RUNNER, AutomationEventsModule } from './automation-events.service';
import { AutomationRunner } from './automation-runner.service';
import { AutomationsController, AutomationsCronController } from './automations.controller';
import { AutomationsService } from './automations.service';

/**
 * 12단계: 업무 자동화 규칙 (워크스페이스 기능).
 * AutomationEventsModule(전역)은 다른 서비스가 사건을 보내는 통로이고, 실제 처리는 이 모듈의 AutomationRunner 가 한다.
 * 백오피스 트리거(거래처·결재·인사)는 해당 기능이 배포에서 꺼져 있으면 숨기고 실행하지 않는다.
 */
@Module({
  imports: [AutomationEventsModule, ProjectsModule, MessengerModule, CalendarModule, CommentsModule],
  controllers: [AutomationsCronController, AutomationsController],
  providers: [AutomationRunner, AutomationActionsService, AutomationsService, { provide: AUTOMATION_RUNNER, useExisting: AutomationRunner }],
  exports: [AutomationRunner],
})
export class AutomationsModule {}
