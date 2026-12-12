-- 10단계: 오류·성능 모니터링, 검색 고도화, 경영 리포트, 공개 사이트 정비
-- oogam_app_phase9.sql 다음에 실행한다. 마이그레이션 적용 전에 pg_trgm 확장이 있어야 한다.

-- 검색 고도화: 한글 부분 검색용 pg_trgm (Supabase 관례대로 extensions 스키마)
create extension if not exists pg_trgm with schema extensions;
-- 유사도 가산점(word_similarity)을 앱이 호출할 수 있도록. 없으면 가산점만 빠지고 검색은 동작한다.
grant usage on schema extensions to oogam_app;

-- 오류·성능 모니터링
-- 근거: monitoring/monitoring.service, monitoring-retention 의 Prisma 사용 내역.
-- 오류 그룹: 생성·발생 횟수/상태 변경·보관 기간 지난 그룹 삭제
grant select, insert, update, delete on oogam.error_groups to oogam_app;
-- 오류 발생 기록: 분당 1건 기록 + 반복 횟수(UPDATE), 30일 지나면 삭제
grant select, insert, update, delete on oogam.error_events to oogam_app;
-- 느린 요청 집계: 시간 단위 upsert, 90일 지나면 삭제
grant select, insert, update, delete on oogam.request_metrics to oogam_app;
-- 크론 실행 기록: 기록·조회, 90일 지나면 삭제 (수정 없음)
grant select, insert, delete on oogam.cron_runs to oogam_app;

-- 경영 리포트
-- 월간 자동 요약 발송 기록: 한 달에 한 번 INSERT 로 중복 발송을 막는다 (수정·삭제 없음)
grant select, insert on oogam.business_report_runs to oogam_app;
-- approval_rules.finalApprover, approval_requests.ruleSummary 는 컬럼만 늘었으므로 기존 grant 로 충분하다.

-- 공개 사이트 정비
-- contact_inquiries 는 컬럼만 늘었고(담당자·동의 버전·거래처 전환), 거래처 전환은 9단계 CRM grant 를 쓴다.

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
