-- 오감 워크스페이스 1단계 — oogam_app 에 사내 협업 테이블 권한 추가 + RLS 정책 (재실행 가능)
-- 전제: oogam_app_least_privilege.sql 을 먼저 실행 (이 파일은 그 위에 "추가"만 한다).
-- 근거: apps/api/src/serverless 가 로드하는 워크스페이스 모듈(문서·DB·프로젝트·캘린더·공지·파일·구성원·설정)의 Prisma 사용 내역.
--
-- 계속 차단 (권한 0): hr_records(민감 인사), business_units·budgets·budget_lines·financial_transactions·
--   transaction_allocations(재무), approval_requests·approval_steps·approval_actions(결재).
--   → 코드 경로가 실수로 닿아도 DB 가 거부한다 (앱은 finance./approvals./hr.sensitive. 권한도 제거).

-- 조직·권한 관리 (구성원 관리·부서·권한 설정 화면)
grant update on oogam.organizations to oogam_app;
grant insert, update, delete on oogam.roles to oogam_app;
grant insert, delete on oogam.role_permissions to oogam_app;
grant insert, update on oogam.departments to oogam_app;
grant insert, update, delete on oogam.resource_grants to oogam_app;
grant insert, delete on oogam.invitations to oogam_app;
grant select, insert, update on oogam.system_settings to oogam_app;
grant insert, update on oogam.workspaces to oogam_app;

-- 협업 콘텐츠 (문서·데이터베이스·프로젝트·업무·캘린더·공지·파일·댓글·활동)
grant select, insert, update, delete on
  oogam.pages, oogam.page_snapshots, oogam.page_updates, oogam.comments, oogam.files, oogam.entity_links,
  oogam.databases, oogam.database_properties, oogam.database_rows, oogam.database_cells,
  oogam.database_views, oogam.database_view_preferences,
  oogam.projects, oogam.project_task_statuses, oogam.project_members, oogam.milestones,
  oogam.tasks, oogam.task_assignees, oogam.task_dependencies,
  oogam.calendar_events, oogam.event_attendees,
  oogam.announcements, oogam.announcement_reads
to oogam_app;
-- 2단계: 구글 캘린더 iCal 연동 (본인 것만, 서버에서 userId 로 제한)
grant select, insert, update, delete on oogam.calendar_feeds, oogam.external_calendars to oogam_app;
-- 3단계: 메신저. 메시지·대화방은 무기한 보관 — 앱 계정은 삭제(DELETE) 권한이 없다(삭제는 내용만 지우는 UPDATE)
grant select, insert, update on oogam.chat_rooms, oogam.chat_members, oogam.chat_messages, oogam.chat_presence to oogam_app;
grant select, insert, update, delete on oogam.chat_reactions, oogam.chat_attachments to oogam_app;
-- 4단계: 회의실·장비 예약, 문서 링크·멘션·즐겨찾기·최근 방문, 웹 푸시 구독
grant select, insert, update on oogam.calendar_resources to oogam_app;
grant select, insert, update, delete on oogam.event_resources, oogam.page_favorites, oogam.page_links, oogam.page_mentions, oogam.page_visits, oogam.push_subscriptions to oogam_app;
grant usage, select on sequence oogam.page_updates_seq_seq to oogam_app;
-- 활동 기록은 추가 전용
grant select, insert on oogam.activity_logs to oogam_app;

-- 민감 테이블은 명시적으로 다시 회수 (이전 실수 방지)
revoke all on oogam.hr_records, oogam.business_units, oogam.budgets, oogam.budget_lines,
  oogam.financial_transactions, oogam.transaction_allocations,
  oogam.approval_requests, oogam.approval_steps, oogam.approval_actions from oogam_app;

-- RLS 정책 재계산: 권한이 있는 테이블에만 oogam_app 정책 (least_privilege.sql 과 동일 규칙)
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
