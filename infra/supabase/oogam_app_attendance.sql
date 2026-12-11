-- 6단계: 출퇴근·근태·연차 + 민감 인사정보 열기 (NEXT_PUBLIC_BACKOFFICE_ENABLED=1 배포)
-- oogam_app_workspace.sql → oogam_app_backoffice.sql 다음에 실행한다. 이후 oogam_app_phase7.sql.
-- 근거: apps/api/src/modules/attendance, employees.service(getHr/updateHr) 의 Prisma 사용 내역.

-- 출퇴근 기록은 upsert(정정 승인) 하지만 지우지 않는다
grant select, insert, update on oogam.attendance_records to oogam_app;
grant select, insert, update on oogam.attendance_corrections to oogam_app;
-- 휴가 신청은 상태 UPDATE 로만 바꾼다 (취소·반려도 행은 남김)
grant select, insert, update on oogam.leave_requests to oogam_app;
-- 연차 원장은 추가 전용 (사용·복구·조정 모두 새 행)
grant select, insert on oogam.leave_ledger to oogam_app;
-- 민감 인사정보: 값은 앱에서 AES-256-GCM 으로 봉인해 저장. 삭제 권한은 주지 않는다
grant select, insert, update on oogam.hr_records to oogam_app;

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
