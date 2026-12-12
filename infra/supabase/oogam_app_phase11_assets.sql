-- 11단계: 비품·자산 관리 (마이그레이션 20261215101000_assets 적용 후 실행)
-- 근거: assets/assets.service, asset-workflow.service, asset-io.service, asset-cron.service, assets.repository 의 Prisma 사용 내역.
-- 백오피스(NEXT_PUBLIC_BACKOFFICE_ENABLED=1) 배포에서만 모듈이 올라가지만, grant 는 배포 형태와 무관하게 부여해도 된다.

-- 분류: 등록·수정·삭제(자산이 없을 때), 자산 번호 발급 시 lastSeq UPDATE
grant select, insert, update, delete on oogam.asset_categories to oogam_app;
-- 자산: 등록·수정·상태 변경, 지급 이력이 없는 자산만 삭제
grant select, insert, update, delete on oogam.assets to oogam_app;
-- 지급·반납 이력: 지급(INSERT)·반납/이관(UPDATE returnedAt). 직접 삭제 없음 (자산 삭제 시 FK CASCADE)
grant select, insert, update on oogam.asset_assignments to oogam_app;
-- 점검·수리 기록: 추가·삭제, 수정 없음
grant select, insert, delete on oogam.asset_maintenances to oogam_app;
-- 만료·점검 알림 발송 기록: 크론이 INSERT ... ON CONFLICT DO NOTHING RETURNING 으로 기록 (수정·삭제 없음)
grant select, insert on oogam.asset_alerts to oogam_app;
-- 자산 사진은 기존 files grant(targetType = ASSET)를, 알림은 notifications grant 를 그대로 쓴다.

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
