import { Module } from '@nestjs/common';
import { EntityAccessModule } from '../access/entity-access.service';
import { GoalsCronController, GoalsController } from './goals.controller';
import { GoalsReminderService } from './goals-reminder.service';
import { GoalsService } from './goals.service';

/** 11단계: 목표·성과 관리(OKR) — 워크스페이스 기능 (백오피스 여부와 무관) */
@Module({
  imports: [EntityAccessModule],
  controllers: [GoalsCronController, GoalsController],
  providers: [GoalsService, GoalsReminderService],
  exports: [GoalsService],
})
export class GoalsModule {}
