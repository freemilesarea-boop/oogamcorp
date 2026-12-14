/**
 * 서버리스(Vercel) 배포 기본값 — 다른 모듈보다 먼저 import 되어야 한다(설정은 처음 읽을 때 캐시됨).
 * 민감 인사정보(hr.sensitive.*)는 6단계부터 백오피스를 연 배포에서만 열린다 — 값은 앱에서 암호화해 저장한다.
 * 재무·전자결재는 NEXT_PUBLIC_BACKOFFICE_ENABLED=1 일 때만 연다 (infra/supabase/oogam_app_workspace.sql).
 */
export const backofficeEnabled = (): boolean =>
  process.env.NEXT_PUBLIC_WORKSPACE_ENABLED === '1' && process.env.NEXT_PUBLIC_BACKOFFICE_ENABLED === '1';

// 백오피스를 연 배포(NEXT_PUBLIC_BACKOFFICE_ENABLED=1)는 결재·재무·근태·민감 인사정보·거래처·급여·자산(11단계)·인사평가(12단계)를 모두 연다
process.env.DISABLED_PERMISSION_PREFIXES ??= backofficeEnabled() ? '' : 'finance.,approvals.,attendance.,hr.sensitive.,crm.,payroll.,assets.,reviews.';


