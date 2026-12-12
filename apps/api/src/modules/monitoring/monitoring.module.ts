import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ClientErrorGuard, MonitoringController, MonitoringPublicController } from './monitoring.controller';
import { MonitoringAdminService } from './monitoring-admin.service';
import { MonitoringInterceptor } from './monitoring.interceptor';
import { MonitoringService } from './monitoring.service';

/**
 * 10단계: 오류·성능 모니터링 (외부 SaaS 없이 우리 DB 에 기록).
 * 전역 인터셉터로 5xx 오류·느린 요청·크론 실행을 기록하고, 시스템 상태 화면 API 를 제공한다.
 * 핵심 관리 기능이므로 백오피스 플래그와 무관하게 항상 포함한다.
 */
@Global()
@Module({
  controllers: [MonitoringPublicController, MonitoringController],
  providers: [MonitoringService, MonitoringAdminService, ClientErrorGuard, { provide: APP_INTERCEPTOR, useClass: MonitoringInterceptor }],
  exports: [MonitoringService],
})
export class MonitoringModule {}
