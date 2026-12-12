-- 9단계: 받은 리포트 처리 흐름 (상태·담당자·메모·묶어 보기·통계·업무 등록)
-- oogam_app_phase8.sql 다음에 실행한다. 마이그레이션 적용 후 실행.

-- 받은 리포트 처리 흐름
-- 근거: integrations/report-workflow.service, integrations/reports.service 의 Prisma 사용 내역.
-- inbound_reports 는 8단계에서 select/insert/update/delete 를 이미 부여했다 (상태·담당자 변경은 UPDATE).
-- 메모·처리 기록: 추가(INSERT)와 조회만 한다. 리포트 삭제 시에는 FK(ON DELETE CASCADE)로 함께 지워진다.
grant select, insert on oogam.inbound_report_notes to oogam_app;
-- 업무로 만들기는 기존 tasks / task_assignees / activity / notifications grant 를 그대로 쓴다.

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
