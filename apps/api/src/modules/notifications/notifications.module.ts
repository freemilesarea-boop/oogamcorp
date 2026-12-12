import { Module } from '@nestjs/common';
import { DashboardModule } from '../dashboard/dashboard.module';
import { DigestService } from './digest.service';
import { NotificationPreferencesService } from './notification-preferences.service';
import { NotificationsController, NotificationsService } from './notifications.controller';

/** 인앱 알림 (생성은 common/notify 의 NotifyService, 이메일 발송은 워커) + 개인 알림 설정 + 아침 업무 요약 */
@Module({
  imports: [DashboardModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationPreferencesService, DigestService],
  exports: [NotificationsService, NotificationPreferencesService],
})
export class NotificationsModule {}
