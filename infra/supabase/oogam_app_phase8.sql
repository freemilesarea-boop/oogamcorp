-- 8단계: 알림·대시보드 고도화
-- oogam_app_phase7.sql 다음에 실행한다.
-- 근거: notifications/notification-preferences.service, notifications/digest.service 의 Prisma 사용 내역.

-- 알림 설정
-- 개인 알림 설정: upsert(아침 요약·푸시 끄기·이메일) + 요약 발송일 기록, 계정 삭제 시 함께 삭제
grant select, insert, update, delete on oogam.notification_preferences to oogam_app;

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
