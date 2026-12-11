/**
 * 서버리스(Vercel) 배포 기본값 — 다른 모듈보다 먼저 import 되어야 한다(설정은 처음 읽을 때 캐시됨).
 * 이 배포는 재무·전자결재·민감 인사정보를 다루지 않는다: 관련 권한을 세션에서 제거하고,
 * DB 계정 oogam_app 에도 해당 테이블 권한을 주지 않는다 (infra/supabase/oogam_app_least_privilege.sql).
 */
process.env.DISABLED_PERMISSION_PREFIXES ??= 'finance.,approvals.,hr.sensitive.';

export {};
