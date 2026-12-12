-- 9단계: 거래처·계약 관리 (CRM)
-- oogam_app_phase8.sql 다음에 실행한다. 마이그레이션 적용 후 실행.

-- 거래처·계약 관리
-- 근거: crm/clients.service, crm/contracts.service, crm/crm-cron.service 의 Prisma 사용 내역.
-- 거래처: 소프트 삭제(deletedAt)·복원만 한다 (DELETE 없음)
grant select, insert, update on oogam.clients to oogam_app;
-- 담당자 연락처: 등록·수정·삭제 (대표 연락처 지정 시 UPDATE)
grant select, insert, update, delete on oogam.client_contacts to oogam_app;
-- 응대 기록: 등록(자동 갱신 메모 포함)·작성자 삭제, 수정 없음
grant select, insert, delete on oogam.client_activities to oogam_app;
-- 계약: 소프트 삭제·복원, Cron 의 만료 처리·자동 갱신·알림 표시(renewalNotifiedFor) UPDATE
grant select, insert, update on oogam.contracts to oogam_app;
-- financial_transactions.clientId 는 컬럼만 늘었으므로 기존 grant 로 충분하다.
-- 계약 첨부 파일은 files(targetType=CONTRACT)를 쓰므로 기존 grant 로 충분하다.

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
