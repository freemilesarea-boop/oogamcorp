-- 13단계: 문서·데이터베이스 노션 대체 (편집기 고도화, 문서 안 데이터베이스, 공유·내보내기·협업, 파일·미디어, 노션 이전)
-- oogam_app_phase12.sql 다음에 실행한다.
-- 순서: ① 마이그레이션 20261218101000_db_pages, 20261218102000_doc_sharing, 20261218103000_media 적용 → ② 이 파일 실행.
-- 편집기 고도화는 테이블 변경이 없다.

-- ───── 문서 안 데이터베이스 (databases/*)
-- 행 템플릿: 생성·수정·삭제
grant select, insert, update, delete on oogam.database_templates to oogam_app;
-- pages.databaseRowId, databases.parentPageId/isInline/nextRowNumber, database_rows.number, database_views.blockId 는
-- 기존 테이블 grant(UPDATE 포함)로 충분하다.

-- ───── 공유·내보내기·협업 (documents/*)
-- 공개 웹 공유 링크: 발급·설정 변경·해제
grant select, insert, update, delete on oogam.page_share_links to oogam_app;
-- 페이지·댓글 이모지 반응: 추가·취소
grant select, insert, update, delete on oogam.reactions to oogam_app;

-- ───── 파일·미디어 (files/*)
grant usage on type oogam."FileUploadStatus" to oogam_app;
grant usage on type oogam."ReactionTarget" to oogam_app;
-- 대용량 업로드 세션: 발급·완료/실패(UPDATE)·크론 만료 정리(DELETE)
grant select, insert, update, delete on oogam.file_uploads to oogam_app;
-- files.downloadCount/lastDownloadedAt 갱신
grant update on oogam.files to oogam_app;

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
