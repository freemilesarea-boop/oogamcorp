import { SetMetadata } from '@nestjs/common';

export const CRON_JOB_KEY = 'oogam:cronJob';

export interface CronJobMeta {
  /** cron-jobs.ts 의 작업 키 */
  key: string;
  /** 성공 후 모니터링 데이터 보관 기간 정리도 함께 실행 (하루 1번 도는 크론 하나에만 지정) */
  retention?: boolean;
}

/**
 * 크론 엔드포인트 표시 — 전역 MonitoringInterceptor 가 실행 결과(성공·실패·소요 시간)를 cron_runs 에 남긴다.
 * CRON_SECRET 미설정(404)·인증 실패(401) 호출은 실행으로 보지 않는다.
 */
export const CronJob = (key: string, opts: { retention?: boolean } = {}) => SetMetadata(CRON_JOB_KEY, { key, ...opts } satisfies CronJobMeta);
