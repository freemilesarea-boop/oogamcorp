/**
 * 서버리스(Vercel) 배포 기본값 — 다른 모듈보다 먼저 import 되어야 한다(설정은 처음 읽을 때 캐시됨).
 * 민감 인사정보는 항상 다루지 않는다(권한 제거, DB 계정 oogam_app 에도 권한 없음).
 * 재무·전자결재는 NEXT_PUBLIC_BACKOFFICE_ENABLED=1 일 때만 연다 (infra/supabase/oogam_app_workspace.sql).
 */
export const backofficeEnabled = (): boolean =>
  process.env.NEXT_PUBLIC_WORKSPACE_ENABLED === '1' && process.env.NEXT_PUBLIC_BACKOFFICE_ENABLED === '1';

// 5단계: 전자결재·재무를 연 배포(NEXT_PUBLIC_BACKOFFICE_ENABLED=1)는 결재·재무 권한을 살리고, 민감 인사정보만 계속 제거한다
process.env.DISABLED_PERMISSION_PREFIXES ??= backofficeEnabled() ? 'hr.sensitive.' : 'finance.,approvals.,hr.sensitive.';


