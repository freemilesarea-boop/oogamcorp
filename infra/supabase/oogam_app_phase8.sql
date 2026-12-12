-- 8단계: 알림·대시보드 고도화, 받은 리포트(외부 연동)
-- oogam_app_phase7.sql 다음에 실행한다. 마이그레이션 적용 후 실행.

-- 알림 설정
-- 근거: notifications/notification-preferences.service, notifications/digest.service 의 Prisma 사용 내역.
grant select, insert, update, delete on oogam.notification_preferences to oogam_app;

-- 받은 리포트 / 외부 연동
-- 근거: integrations/integration-tokens.service, integrations/reports.service 의 Prisma 사용 내역.
-- 연동 토큰: 삭제하지 않고 폐기(revokedAt)만 한다. 사용 시각(lastUsedAt) UPDATE
grant select, insert, update on oogam.integration_tokens to oogam_app;
-- 받은 리포트: 수신(INSERT), 외부 연동 관리 권한자의 삭제
grant select, insert, update, delete on oogam.inbound_reports to oogam_app;
-- notifications 는 enum 값(REPORT)만 늘었으므로 기존 grant 로 충분하다.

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
