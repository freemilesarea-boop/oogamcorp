import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { loadConfig } from './config/configuration';
import { redactUrl } from './common/utils/log-redact';
import { ActivityModule } from './common/activity/activity.service';
import { AuditModule } from './common/audit/audit.service';
import { AuthCoreModule } from './common/auth/auth-core.module';
import { AuthGuard } from './common/auth/auth.guard';
import { PrismaExceptionFilter } from './common/filters/prisma-exception.filter';
import { NotifyModule } from './common/notify/notify.service';
import { PrismaModule } from './common/prisma/prisma.service';
import { QueueModule } from './common/queue/queue.service';
import { RedisModule } from './common/redis/redis.service';
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { ApprovalsModule } from './modules/approvals/approvals.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { AuditLogsModule } from './modules/audit-logs/audit-logs.module';
import { AuthModule } from './modules/auth/auth.module';
import { CalendarModule } from './modules/calendar/calendar.module';
import { MessengerModule } from './modules/messenger/messenger.controller';
import { RealtimeModule } from './common/realtime/realtime.service';
import { CmsModule } from './modules/cms/cms.module';
import { CrmModule } from './modules/crm/crm.module';
import { CommentsModule } from './modules/comments/comments.module';
import { EntityAccessModule } from './modules/access/entity-access.service';
import { DirectoryModule } from './modules/directory/directory.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { DatabasesModule } from './modules/databases/databases.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { LinkPreviewModule } from './modules/link-preview/link-preview.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { FilesModule } from './modules/files/files.module';
import { FinanceModule } from './modules/finance/finance.module';
import { HealthModule } from './modules/health/health.module';
import { HrModule } from './modules/hr/hr.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ProjectsModule } from './modules/projects/projects.module';
import { PublicSiteModule } from './modules/public-site/public-site.module';
import { SearchModule } from './modules/search/search.module';
import { SettingsModule } from './modules/settings/settings.module';
import { TeamsModule } from './modules/teams/teams.module';
import { WorkspacesModule } from './modules/workspaces/workspaces.module';
import { MonitoringModule } from './modules/monitoring/monitoring.module';
import { GoalsModule } from './modules/goals/goals.module';
import { WorkReportsModule } from './modules/work-reports/work-reports.module';
import { MeetingsModule } from './modules/meetings/meetings.module';
import { ReservationsModule } from './modules/reservations/reservations.module';
import { SurveysModule } from './modules/surveys/surveys.module';
import { AssetsModule } from './modules/assets/assets.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { AutomationsModule } from './modules/automations/automations.module';

const cfg = loadConfig();

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        level: cfg.logLevel,
        genReqId: (req) => (req.headers['x-request-id'] as string) ?? randomUUID(),
        redact: { paths: ['req.headers.cookie', 'req.headers["x-csrf-token"]', 'req.headers.authorization', 'res.headers["set-cookie"]'], remove: true },
        autoLogging: { ignore: (req) => (req.url ?? '').includes('/health') },
        transport: cfg.env === 'development' ? { target: 'pino-pretty', options: { singleLine: true } } : undefined,
        quietReqLogger: true,
        // 요청 본문은 로깅하지 않으며, URL 의 민감 쿼리 값(토큰·비밀번호 등)은 마스킹
        serializers: {
          req: (req: { id?: unknown; method?: string; url?: string; remoteAddress?: string }) => ({ id: req.id, method: req.method, url: redactUrl(req.url), remoteAddress: req.remoteAddress }),
        },
        enabled: cfg.env !== 'test',
      },
    }),
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: cfg.env === 'test' ? 10_000 : 300 }],
      errorMessage: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
    }),
    PrismaModule,
    RedisModule,
    QueueModule,
    AuthCoreModule,
    AuditModule,
    ActivityModule,
    RealtimeModule,
    NotifyModule,
    HealthModule,
    AuthModule,
    EntityAccessModule,
    DirectoryModule,
    EmployeesModule,
    TeamsModule,
    WorkspacesModule,
    DocumentsModule,
    LinkPreviewModule,
    CommentsModule,
    FilesModule,
    NotificationsModule,
    AnnouncementsModule,
    DatabasesModule,
    ProjectsModule,
    CalendarModule,
    MessengerModule,
    ApprovalsModule,
    FinanceModule,
    AttendanceModule,
    CmsModule,
    PublicSiteModule,
    AuditLogsModule,
    SettingsModule,
    SearchModule,
    DashboardModule,
    IntegrationsModule,
    CrmModule,
    HrModule,
    // 10단계: 오류·성능 모니터링
    MonitoringModule,
    // 11단계: 목표·성과 관리(OKR)
    GoalsModule,
    WorkReportsModule,
    MeetingsModule,
    // 11단계: 회의실·장비 예약
    ReservationsModule,
    // 11단계: 사내 설문·투표
    SurveysModule,
    // 11단계: 비품·자산 관리
    AssetsModule,
    // 12단계: 인사평가·피드백
    ReviewsModule,
    // 12단계: 업무 자동화 규칙
    AutomationsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
  ],
})
export class AppModule {}
