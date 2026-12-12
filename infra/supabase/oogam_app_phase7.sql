-- 7단계: 프로젝트 템플릿·반복 업무, 결재 양식·전결 규정, 연차 사용 촉진·월말 마감
-- oogam_app_workspace.sql → oogam_app_backoffice.sql → oogam_app_attendance.sql 다음에 실행한다.
-- 근거: projects/templates.service, approvals/approval-settings.service,
--       attendance/leave-promotion.service, attendance/attendance-close.service 의 Prisma 사용 내역.
-- tasks·approval_requests 는 열만 늘었으므로 기존 grant 로 충분하다.

-- 업무·프로젝트 템플릿: 작성자/관리자가 삭제할 수 있다
grant select, insert, update, delete on oogam.work_templates to oogam_app;
-- 결재 양식: 사용 중지(isActive=false), 한 번도 쓰이지 않은 양식만 삭제
grant select, insert, update, delete on oogam.approval_templates to oogam_app;
-- 전결 규정은 삭제 API 가 있다
grant select, insert, update, delete on oogam.approval_rules to oogam_app;
-- 연차 사용 촉진 증빙: 추가 전용(전달 시각 deliveredAt 만 UPDATE)
grant select, insert, update on oogam.leave_promotions to oogam_app;
-- 월말 마감: upsert + 마감 해제 UPDATE
grant select, insert, update on oogam.attendance_month_closes to oogam_app;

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
