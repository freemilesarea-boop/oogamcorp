-- 11단계: 목표·성과 관리(OKR), 비품·자산 관리, 회의실·장비 예약, 사내 설문·투표
-- oogam_app_phase10.sql 다음에 실행한다.
-- 순서: ① 아래 btree_gist 확장 설치 → ② 마이그레이션 4개 적용(okr → assets → reservations → surveys) → ③ 이 파일의 나머지 실행.

-- 예약 중복 방지 배제 제약(EXCLUDE USING gist, uuid =)에 필요. Supabase 관례대로 extensions 스키마.
create extension if not exists btree_gist with schema extensions;

-- ───── 목표·성과 관리(OKR) — goals/* 의 Prisma 사용 내역
-- 주기: 생성·수정(마감/보관), 삭제 없음
grant select, insert, update on oogam.goal_cycles to oogam_app;
-- 목표·핵심 결과: 생성·수정·소프트 삭제(UPDATE)
grant select, insert, update on oogam.objectives to oogam_app;
grant select, insert, update on oogam.key_results to oogam_app;
-- 체크인: 기록만 (수정·삭제 없음)
grant select, insert on oogam.key_result_check_ins to oogam_app;
-- 업무·프로젝트 연결: 교체 시 삭제 후 재생성
grant select, insert, delete on oogam.key_result_links to oogam_app;

-- ───── 비품·자산 관리 — assets/* 의 Prisma 사용 내역 (백오피스 배포에서만 모듈이 올라가지만 grant 는 무관)
-- 분류: 등록·수정·삭제(자산이 없을 때), 자산 번호 발급 시 lastSeq UPDATE
grant select, insert, update, delete on oogam.asset_categories to oogam_app;
-- 자산: 등록·수정·상태 변경, 지급 이력이 없는 자산만 삭제
grant select, insert, update, delete on oogam.assets to oogam_app;
-- 지급·반납 이력: 지급(INSERT)·반납/이관(UPDATE returnedAt). 직접 삭제 없음 (자산 삭제 시 FK CASCADE)
grant select, insert, update on oogam.asset_assignments to oogam_app;
-- 점검·수리 기록: 추가·삭제, 수정 없음
grant select, insert, delete on oogam.asset_maintenances to oogam_app;
-- 만료·점검 알림 발송 기록: INSERT ... ON CONFLICT DO NOTHING (수정·삭제 없음)
grant select, insert on oogam.asset_alerts to oogam_app;

-- ───── 회의실·장비 예약 — reservations/* 의 Prisma 사용 내역
-- 자원: 등록·수정·비활성화(UPDATE), 삭제 없음
grant select, insert, update on oogam.reservation_resources to oogam_app;
-- 반복 예약 묶음·예약: 생성·수정·취소(UPDATE status)
grant select, insert, update on oogam.booking_series to oogam_app;
grant select, insert, update on oogam.bookings to oogam_app;
-- 참석자: 예약 수정 시 교체(삭제 후 재생성)·응답 상태 변경
grant select, insert, update, delete on oogam.booking_attendees to oogam_app;

-- ───── 사내 설문·투표 — surveys/* 의 Prisma 사용 내역
-- 설문: 생성·수정·마감·소프트 삭제(UPDATE)
grant select, insert, update on oogam.surveys to oogam_app;
-- 문항·선택지: 초안 수정 시 교체(삭제 후 재생성)
grant select, insert, update, delete on oogam.survey_questions to oogam_app;
grant select, insert, update, delete on oogam.survey_options to oogam_app;
-- 응답: 제출·수정(마감 전), 익명 설문은 트리거가 응답자 정보를 지운다
grant select, insert, update on oogam.survey_responses to oogam_app;
-- 답변: 응답 수정 시 교체(삭제 후 재생성)
grant select, insert, update, delete on oogam.survey_answers to oogam_app;
-- 참여 기록(중복 응답 방지·미응답자 알림): 기록, 익명 검사용 UPDATE
grant select, insert, update on oogam.survey_participations to oogam_app;

-- 첨부·알림·감사 로그·캘린더는 기존 grant 를 그대로 쓴다.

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
