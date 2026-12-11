-- 오감 워크스페이스 5단계 — 전자결재·재무 열기 (재실행 가능)
-- 전제: oogam_app_least_privilege.sql → oogam_app_workspace.sql 을 먼저 실행.
-- 앱 쪽 스위치: NEXT_PUBLIC_BACKOFFICE_ENABLED=1 일 때만 결재·재무 화면/API/권한이 열린다.
-- 근거: apps/api/src/modules/approvals·finance 의 Prisma 사용 내역.
-- hr_records(민감 인사)는 이 파일에서는 열지 않는다 → 6단계 oogam_app_attendance.sql 에서 연다.

-- 결재: 요청은 지우지 않고(회수·반려는 상태 UPDATE), 처리 기록(approval_actions)은 추가 전용
grant select, insert, update on oogam.approval_requests to oogam_app;
grant select, insert, update, delete on oogam.approval_steps to oogam_app;
grant select, insert on oogam.approval_actions to oogam_app;

-- 재무: 거래·예산은 소프트 삭제(UPDATE), 사업 단위·예산 항목·배분은 실제 삭제가 있다
grant select, insert, update, delete on oogam.business_units, oogam.budget_lines, oogam.transaction_allocations to oogam_app;
grant select, insert, update on oogam.budgets, oogam.financial_transactions to oogam_app;

-- RLS 정책 재계산 (oogam_app_workspace.sql 과 동일 규칙)
do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'oogam' and c.relkind = 'r' loop
    execute format('alter table oogam.%I enable row level security', t);
    execute format('drop policy if exists oogam_app_access on oogam.%I', t);
    if exists (select 1 from information_schema.role_table_grants g where g.table_schema = 'oogam' and g.table_name = t and g.grantee = 'oogam_app') then
      execute format('create policy oogam_app_access on oogam.%I for all to oogam_app using (true) with check (true)', t);
    end if;
  end loop;
end $$;
