import type { AppConfig } from '../../config/configuration';
import { configuredRevenueFeeds } from '../finance/revenue-sources';

export interface CronJobDef {
  key: string;
  label: string;
  path: string;
  schedule: string;
  /** 정상이라면 이 간격(분) 안에 한 번은 실행돼야 한다 */
  intervalMinutes: number;
  /** 이 배포에서 실제로 호출되는지 (CRON_SECRET·기능 활성 여부) */
  enabled: (cfg: AppConfig) => boolean;
}

const featureOn = (cfg: AppConfig, prefix: string) => !cfg.disabledPermissionPrefixes.some((d) => prefix.startsWith(d));

/** apps/web/vercel.json 의 crons 와 같은 목록 (새 크론을 추가하면 여기에도 추가) */
export const CRON_JOBS: CronJobDef[] = [
  { key: 'calendar.google', label: '구글 캘린더 동기화', path: '/api/v1/calendar/google/cron', schedule: '*/15 * * * *', intervalMinutes: 15, enabled: (c) => !!c.cronSecret && c.google.enabled },
  { key: 'attendance', label: '연차 자동 부여·사용 촉진', path: '/api/v1/attendance/cron', schedule: '10 15 * * *', intervalMinutes: 1440, enabled: (c) => !!c.cronSecret && featureOn(c, 'attendance.') },
  { key: 'notifications.digest', label: '아침 업무 요약 알림 · 모니터링 데이터 정리', path: '/api/v1/notifications/digest/cron', schedule: '40 23 * * *', intervalMinutes: 1440, enabled: (c) => !!c.cronSecret },
  { key: 'crm', label: '계약 만료·자동 갱신', path: '/api/v1/crm/cron', schedule: '20 0 * * *', intervalMinutes: 1440, enabled: (c) => !!c.cronSecret && featureOn(c, 'crm.') },
  // 10단계: 월간 경영 요약 알림 (매월 1~3일 09:30 KST — 3일 중 처음 성공한 날 한 번만 발송)
  { key: 'finance.reports', label: '월간 경영 요약 알림', path: '/api/v1/finance/reports/cron', schedule: '30 0 1-3 * *', intervalMinutes: 44640, enabled: (c) => !!c.cronSecret && featureOn(c, 'finance.') },
  // 총 매출: 서비스(srr.kr·듣다·스튜디오보다·E2UM) 결제 읽어 오기 (10분마다, 접속 주소가 하나라도 있을 때만)
  { key: 'finance.revenue', label: '총 매출 서비스 결제 동기화', path: '/api/v1/finance/revenue/cron', schedule: '*/10 * * * *', intervalMinutes: 10, enabled: (c) => !!c.cronSecret && featureOn(c, 'finance.') && Object.keys(configuredRevenueFeeds()).length > 0 },
  // 11단계: 목표 주간 체크인 알림 (매주 월요일 09:10 KST)
  { key: 'goals.reminders', label: '목표 주간 체크인 알림', path: '/api/v1/goals/cron', schedule: '10 0 * * 1', intervalMinutes: 10080, enabled: (c) => !!c.cronSecret && featureOn(c, 'goals.') },
  { key: 'reservations', label: '예약 시작 전 알림·반복 예약 회차 생성', path: '/api/v1/reservations/cron', schedule: '*/15 * * * *', intervalMinutes: 15, enabled: (c) => !!c.cronSecret },
  { key: 'surveys', label: '설문 자동 마감·마감 임박 알림', path: '/api/v1/surveys/cron', schedule: '15 * * * *', intervalMinutes: 60, enabled: (c) => !!c.cronSecret },
  { key: 'assets', label: '자산 보증·라이선스 만료·점검 알림', path: '/api/v1/assets/cron', schedule: '30 0 * * *', intervalMinutes: 1440, enabled: (c) => !!c.cronSecret && featureOn(c, 'assets.') },
  // 12단계: 인사평가 단계 시작·마감 임박 알림 (매일 09:05 KST)
  { key: 'reviews', label: '인사평가 단계 시작·마감 임박 알림', path: '/api/v1/reviews/cron', schedule: '5 0 * * *', intervalMinutes: 1440, enabled: (c) => !!c.cronSecret && featureOn(c, 'reviews.') },
  // 12단계: 업무 자동화 — 재시도·예약 트리거·마감 임박·90일 지난 실행 기록 정리
  { key: 'automations', label: '업무 자동화 재시도·예약 실행', path: '/api/v1/automations/cron', schedule: '*/15 * * * *', intervalMinutes: 15, enabled: (c) => !!c.cronSecret },
  // 13단계: 완료되지 않은 대용량 직접 업로드 정리 (매일 04:40 KST)
  { key: 'files.cleanup', label: '미완료 파일 업로드 정리', path: '/api/v1/files/cron', schedule: '40 19 * * *', intervalMinutes: 1440, enabled: (c) => !!c.cronSecret },
  // 15단계: 문서 날짜 멘션 리마인더 (5분마다)
  { key: 'docs.reminders', label: '문서 날짜 리마인더', path: '/api/v1/documents/reminders/cron', schedule: '*/5 * * * *', intervalMinutes: 5, enabled: (c) => !!c.cronSecret },
];

/** 지연 판정 여유: 간격의 25% (최소 10분) */
export function overdueAfterMinutes(intervalMinutes: number): number {
  return intervalMinutes + Math.max(10, Math.round(intervalMinutes * 0.25));
}
