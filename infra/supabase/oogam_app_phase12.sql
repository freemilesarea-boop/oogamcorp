-- 12단계: 인사평가·피드백, 업무 자동화 규칙 (마이그레이션 20261216100000_reviews, 20261216101000_automations 적용 후 실행)
-- oogam_app_phase11.sql 다음에 실행한다.
-- 순서: ① 마이그레이션 20261216100000_reviews, 20261216101000_automations 적용 → ② 이 파일 실행.

-- ───── reviews/* 의 Prisma 사용 내역
-- 평가 양식: 생성·수정·보관/복원(UPDATE archivedAt), 삭제 없음
grant select, insert, update on oogam.review_templates to oogam_app;
-- 평가 주기: 생성·수정·단계 진행(UPDATE), 준비 중(DRAFT) 주기만 삭제
grant select, insert, update, delete on oogam.review_cycles to oogam_app;
-- 평가 대상자: 자동 생성(createMany)·평가자 변경·보정·결과 확인(UPDATE), 자기 평가 단계까지 대상자 제외(DELETE)
grant select, insert, update, delete on oogam.review_participants to oogam_app;
-- 평가서: 임시 저장·제출(UPDATE), 평가자 변경·동료 지명 취소 시 임시 저장본 삭제(DELETE)
grant select, insert, update, delete on oogam.reviews to oogam_app;
-- 동료 지명: 지명(upsert)·승인/반려(UPDATE)·취소(DELETE)
grant select, insert, update, delete on oogam.review_peer_nominations to oogam_app;
-- 단계 시작·마감 임박 알림 기록: INSERT ... ON CONFLICT DO NOTHING, 마감일 변경 시 해당 단계 기록 삭제
grant select, insert, delete on oogam.review_reminders to oogam_app;
-- 상시 피드백·칭찬: 작성·소프트 삭제(UPDATE deletedAt)
grant select, insert, update on oogam.feedbacks to oogam_app;
-- 피드백 요청: 요청·답변/거절(UPDATE status)
grant select, insert, update on oogam.feedback_requests to oogam_app;
-- 1:1 미팅 노트: 작성·수정·소프트 삭제(UPDATE deletedAt)
grant select, insert, update on oogam.one_on_ones to oogam_app;

-- 알림·감사 로그·목표(OKR 결과 블록 읽기)는 기존 grant 를 그대로 쓴다.

-- ───── 업무 자동화 규칙 — automations/* 의 Prisma 사용 내역
-- 규칙: 생성·수정·활성 전환·소프트 삭제(UPDATE). 직접 삭제 없음
grant select, insert, update on oogam.automation_rules to oogam_app;
-- 실행 기록: 기록·상태 갱신·재시도, 90일 지난 기록은 크론이 삭제
grant select, insert, update, delete on oogam.automation_runs to oogam_app;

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
