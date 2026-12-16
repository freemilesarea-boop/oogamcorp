/**
 * 서버리스(Vercel) 전용 "홈페이지 CMS" 백엔드 진입점.
 *
 * 아래 모듈을 같은 코드로 구동한다. 재무·전자결재는 NEXT_PUBLIC_BACKOFFICE_ENABLED=1 일 때만 포함한다.
 *   - 인증(로그인·MFA·세션·CSRF·권한) : AuthModule + 전역 AuthGuard (기존 로직 그대로)
 *   - 홈페이지 CMS                     : CmsModule (사업 영역·이미지·변경 이력 포함)
 *   - 공개 홈페이지 API                : PublicSiteModule
 *   - 인앱 알림                        : NotificationsModule
 *   - 오감 워크스페이스                : 문서·DB·프로젝트·캘린더·공지·파일·검색·구성원 등 (웹 미들웨어 플래그로 노출 제어)
 * 포함되지 않은 모듈(꺼진 재무·결재, 헬스체크)의 API 는 이 배포에 라우트 자체가 존재하지 않는다(404).
 *
 * Redis·BullMQ 는 사용하지 않는다: 이메일 큐는 비활성(No-op) — SMTP 도입 시 별도 워커로 확장.
 */
import { backofficeEnabled } from './env-defaults';
import 'reflect-metadata';
import { ConsoleLogger, Global, Injectable, Logger, Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import helmet from 'helmet';

// Redis 미사용 배포 — 설정 로더의 필수값 검사를 통과시키기 위한 자리표시자 (연결하지 않음)
process.env.REDIS_URL ||= 'redis://redis-not-used.invalid:6379';

import { AuditModule } from '../common/audit/audit.service';
import { AuthCoreModule } from '../common/auth/auth-core.module';
import { AuthGuard } from '../common/auth/auth.guard';
import type { AuthContext } from '../common/auth/auth.types';
import { SessionService } from '../common/auth/session.service';
import { PrismaExceptionFilter } from '../common/filters/prisma-exception.filter';
import { NotifyModule } from '../common/notify/notify.service';
import { PrismaModule } from '../common/prisma/prisma.service';
import { QueueService } from '../common/queue/queue.service';
import { loadConfig } from '../config/configuration';
import { ActivityModule } from '../common/activity/activity.service';
import { EntityAccessModule } from '../modules/access/entity-access.service';
import { ApprovalsModule } from '../modules/approvals/approvals.module';
import { AttendanceModule } from '../modules/attendance/attendance.module';
import { AnnouncementsModule } from '../modules/announcements/announcements.module';
import { AuditLogsModule } from '../modules/audit-logs/audit-logs.module';
import { AuthModule } from '../modules/auth/auth.module';
import { CalendarModule } from '../modules/calendar/calendar.module';
import { MessengerModule } from '../modules/messenger/messenger.controller';
import { RealtimeModule } from '../common/realtime/realtime.service';
import { CommentsModule } from '../modules/comments/comments.module';
import { DashboardModule } from '../modules/dashboard/dashboard.module';
import { DatabasesModule } from '../modules/databases/databases.module';
import { DirectoryModule } from '../modules/directory/directory.module';
import { DocumentsModule } from '../modules/documents/documents.module';
import { LinkPreviewModule } from '../modules/link-preview/link-preview.module';
import { EmployeesModule } from '../modules/employees/employees.module';
import { FilesModule } from '../modules/files/files.module';
import { HrModule } from '../modules/hr/hr.module';
import { IntegrationsModule } from '../modules/integrations/integrations.module';
import { ProjectsModule } from '../modules/projects/projects.module';
import { SearchModule } from '../modules/search/search.module';
import { SettingsModule } from '../modules/settings/settings.module';
import { TeamsModule } from '../modules/teams/teams.module';
import { WorkspacesModule } from '../modules/workspaces/workspaces.module';
import { CmsModule } from '../modules/cms/cms.module';
import { CrmModule } from '../modules/crm/crm.module';
import { NotificationsModule } from '../modules/notifications/notifications.module';
import { PublicSiteModule } from '../modules/public-site/public-site.module';
import { PublicSiteService, type ReadOpts } from '../modules/public-site/public-site.service';
import { MonitoringModule } from '../modules/monitoring/monitoring.module';
import { GoalsModule } from '../modules/goals/goals.module';
import { WorkReportsModule } from '../modules/work-reports/work-reports.module';
import { MeetingsModule } from '../modules/meetings/meetings.module';
import { ReservationsModule } from '../modules/reservations/reservations.module';
import { SurveysModule } from '../modules/surveys/surveys.module';
import { AssetsModule } from '../modules/assets/assets.module';
import { ReviewsModule } from '../modules/reviews/reviews.module';
import { AutomationsModule } from '../modules/automations/automations.module';

/** 큐 없음: 이메일 작업은 기록만 생략 (인앱 알림은 DB 에 정상 저장) */
@Injectable()
class NoopQueueService {
  async enqueueEmail(): Promise<void> {}
  async enqueueInvitationEmail(): Promise<void> {}
  async onModuleDestroy(): Promise<void> {}
}

@Global()
@Module({ providers: [{ provide: QueueService, useClass: NoopQueueService }], exports: [QueueService] })
class NoQueueModule {}

@Module({
  imports: [
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 300 }],
      errorMessage: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
    }),
    PrismaModule,
    NoQueueModule,
    AuthCoreModule,
    AuditModule,
    RealtimeModule,
    NotifyModule,
    AuthModule,
    CmsModule,
    PublicSiteModule,
    NotificationsModule,
    // 오감 워크스페이스 (사내 협업). 화면·API 노출은 웹 미들웨어의 NEXT_PUBLIC_WORKSPACE_ENABLED 로 제어한다.
    // 재무·전자결재 모듈은 NEXT_PUBLIC_BACKOFFICE_ENABLED=1 일 때만 올린다. 꺼져 있으면 관련 권한도 세션에서 제거된다.
    ActivityModule,
    EntityAccessModule,
    DirectoryModule,
    EmployeesModule,
    TeamsModule,
    WorkspacesModule,
    DocumentsModule,
    LinkPreviewModule,
    CommentsModule,
    FilesModule,
    AnnouncementsModule,
    DatabasesModule,
    ProjectsModule,
    CalendarModule,
    MessengerModule,
    SearchModule,
    DashboardModule,
    SettingsModule,
    AuditLogsModule,
    // 8단계: 외부 연동 토큰 + 받은 리포트 (Claude 루틴 등)
    IntegrationsModule,
    // 5단계: 전자결재(재무 모듈 포함) — NEXT_PUBLIC_BACKOFFICE_ENABLED=1 일 때만
    ...(backofficeEnabled() ? [ApprovalsModule] : []),
    // 6단계: 출퇴근·근태·연차
    ...(backofficeEnabled() ? [AttendanceModule] : []),
    // 9단계: 거래처·계약 관리
    ...(backofficeEnabled() ? [CrmModule] : []),
    // 9단계: 인사 고도화 (급여명세서·입사·퇴사 체크리스트·증명서)
    ...(backofficeEnabled() ? [HrModule] : []),
    // 10단계: 오류·성능 모니터링 (핵심 관리 기능 — 백오피스 여부와 무관)
    MonitoringModule,
    // 11단계: 목표·성과 관리(OKR) — 워크스페이스 기능 (백오피스 여부와 무관)
    GoalsModule,
    WorkReportsModule,
    MeetingsModule,
    // 11단계: 회의실·장비 예약 (워크스페이스 기능)
    ReservationsModule,
    // 11단계: 사내 설문·투표 (워크스페이스 기능)
    SurveysModule,
    // 11단계: 비품·자산 관리 (구입가·감가상각 = 재무 정보) — NEXT_PUBLIC_BACKOFFICE_ENABLED=1 일 때만
    ...(backofficeEnabled() ? [AssetsModule] : []),
    // 12단계: 인사평가·피드백 (인사 정보) — NEXT_PUBLIC_BACKOFFICE_ENABLED=1 일 때만
    ...(backofficeEnabled() ? [ReviewsModule] : []),
    // 12단계: 업무 자동화 규칙 (워크스페이스 기능 — 백오피스 트리거는 해당 기능이 켜진 배포에서만 동작)
    AutomationsModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
  ],
})
export class SiteCmsModule {}

function configure(app: INestApplication): void {
  const express = app.getHttpAdapter().getInstance();
  express.set('trust proxy', 1);
  express.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use((_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    next();
  });
  app.use(cookieParser());
  (app as unknown as { useBodyParser: (t: string, o: object) => void }).useBodyParser('json', { limit: '1mb' });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: false } }));
}

let appPromise: Promise<INestApplication> | null = null;

/** 서버 기동 때 라우트 수백 개를 한 줄씩 출력하는 일반 로그는 생략 (콜드 스타트 단축·로그 소음 감소). 경고·오류는 그대로 */
const BOOT_NOISE = new Set(['RouterExplorer', 'RoutesResolver', 'InstanceLoader', 'NestFactory', 'NestApplication']);
export class QuietBootLogger extends ConsoleLogger {
  override log(message: unknown, context?: string) {
    if (context && BOOT_NOISE.has(context)) return;
    super.log(message, context);
  }
}
function quietBootLogger() {
  const l = new QuietBootLogger();
  l.setLogLevels(['error', 'warn', 'log', 'fatal']);
  return l;
}

/** 연결 문자열이 로그에 남지 않도록 자격 증명 부분을 가린다 */
export function redactSecrets(text: string): string {
  return text.replace(/(postgres(?:ql)?:\/\/)[^@\s]*@/gi, '$1***@').replace(/sb_secret_[A-Za-z0-9_-]+/g, 'sb_secret_***');
}

/**
 * 기동 실패 원인 분류 — 응답에는 이 코드만 노출한다(비밀값·연결 문자열·내부 메시지는 노출하지 않음).
 * 운영자는 로그인 화면 오류 문구의 코드로 원인을 바로 알 수 있다 (docs/CMS_GO_LIVE.md 6장).
 */
export function classifyBootError(e: unknown): string {
  const msg = String((e as Error)?.message ?? e);
  const code = (e as { errorCode?: string; code?: string })?.errorCode ?? (e as { code?: string })?.code;
  const missing = /필수 환경변수 누락: ([A-Z0-9_]+)/.exec(msg);
  if (missing) return `CMS_ENV_MISSING_${missing[1]}`;
  if (/Tenant or user not found/i.test(msg)) return 'CMS_DB_POOLER_USER';
  if (code === 'P1000' || /Authentication failed|password authentication failed/i.test(msg)) return 'CMS_DB_AUTH';
  if (code === 'P1001' || code === 'P1002' || /Can't reach database server|timed out/i.test(msg)) return 'CMS_DB_UNREACHABLE';
  if (code === 'P1013' || /database string is invalid|invalid port|invalid connection string/i.test(msg)) return 'CMS_DB_URL_INVALID';
  if (code === 'P1003' || /does not exist/i.test(msg)) return 'CMS_DB_NOT_FOUND';
  if (code === 'P1010' || /permission denied/i.test(msg)) return 'CMS_DB_PERMISSION';
  if (/query engine|libquery_engine|could not locate the Query Engine/i.test(msg)) return 'CMS_PRISMA_ENGINE';
  return 'CMS_BOOT_FAILED';
}

/** 콜드 스타트 시 1회 생성 후 재사용 */
export function getApp(): Promise<INestApplication> {
  appPromise ??= (async () => {
    loadConfig(); // 필수 환경변수 검증 (누락 시 즉시 실패)
    const app = await NestFactory.create(SiteCmsModule, { logger: quietBootLogger(), bodyParser: true });
    configure(app);
    await app.init();
    new Logger('SiteCms').log('홈페이지 CMS 백엔드 준비 완료');
    return app;
  })().catch((e: unknown) => {
    appPromise = null; // 다음 요청에서 재시도
    throw e;
  });
  return appPromise;
}

/** Node req/res 를 Nest(Express)로 전달 — Next.js pages/api 라우트에서 사용 */
export async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const app = await getApp();
  const express = app.getHttpAdapter().getInstance() as (q: IncomingMessage, s: ServerResponse) => void;
  await new Promise<void>((resolve) => {
    res.on('finish', resolve);
    res.on('close', resolve);
    express(req, res);
  });
}

let portPromise: Promise<number> | null = null;

/** 루프백(127.0.0.1) 전용 내부 HTTP 포트 — 같은 함수 안의 Next 라우트 핸들러만 호출한다 */
export function internalPort(): Promise<number> {
  portPromise ??= new Promise<number>((resolve, reject) => {
    const server = createServer((req, res) => {
      handle(req, res).catch((e: unknown) => {
        const code = classifyBootError(e);
        new Logger('SiteCms').error(`요청 처리 실패 [${code}]: ${redactSecrets(String((e as Error)?.message ?? e))}`);
        if (!res.headersSent) res.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ statusCode: 503, code, message: `일시적으로 서비스를 이용할 수 없습니다. (오류 코드: ${code})` }));
      });
    });
    server.keepAliveTimeout = 5_000;
    server.on('error', (e) => {
      portPromise = null;
      reject(e);
    });
    server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
  });
  return portPromise;
}

/** 공개 홈페이지 데이터 (서버 컴포넌트에서 HTTP 없이 직접 호출) */
export async function publicSite(): Promise<PublicSiteService> {
  return (await getApp()).get(PublicSiteService);
}

/** 세션 쿠키 → 인증 컨텍스트 (만료·비활성·MFA 미완료 판정 포함). 미리보기 권한 확인용 */
export async function resolveSession(token: string | undefined): Promise<AuthContext | null> {
  if (!token) return null;
  return (await getApp()).get(SessionService).resolve(token);
}

export function sessionCookieName(): string {
  return loadConfig().cookie.sessionName;
}

export { drainPending } from '../common/notify/push.service';
export type { AuthContext, ReadOpts };
