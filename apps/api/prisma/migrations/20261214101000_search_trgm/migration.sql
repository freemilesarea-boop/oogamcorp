-- 10단계: 통합 검색 고도화 — pg_trgm GIN 인덱스 (한국어 부분 일치·ILIKE '%검색어%' 가속)
-- 필수 확장: pg_trgm. 이 마이그레이션은 확장을 만들지 않는다 (운영 Supabase 는 extensions 스키마에 설치).
-- 연산자 클래스 gin_trgm_ops 는 스키마 없이 쓴다. 연결 URL 의 schema 파라미터가 search_path 를 그 스키마 하나로 고정하므로,
-- 확장이 public 또는 extensions(Supabase 기본) 스키마에 있어도 찾을 수 있게 이 세션의 search_path 뒤에 두 스키마를 덧붙인다
-- (존재하지 않는 스키마는 무시된다. 테이블 생성 위치인 첫 번째 스키마는 바뀌지 않는다).
SELECT set_config('search_path', current_setting('search_path') || ', public, extensions', false);

-- CreateIndex
CREATE INDEX "announcements_title_trgm_idx" ON "announcements" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "announcements_body_trgm_idx" ON "announcements" USING GIN ("body" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "client_contacts_name_trgm_idx" ON "client_contacts" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "client_contacts_phone_trgm_idx" ON "client_contacts" USING GIN ("phone" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "client_contacts_email_trgm_idx" ON "client_contacts" USING GIN ("email" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "clients_name_trgm_idx" ON "clients" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "clients_businessNumber_trgm_idx" ON "clients" USING GIN ("businessNumber" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "clients_representative_trgm_idx" ON "clients" USING GIN ("representative" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "clients_phone_trgm_idx" ON "clients" USING GIN ("phone" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "clients_email_trgm_idx" ON "clients" USING GIN ("email" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "contracts_title_trgm_idx" ON "contracts" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "contracts_number_trgm_idx" ON "contracts" USING GIN ("number" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "files_originalName_trgm_idx" ON "files" USING GIN ("originalName" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "inbound_reports_title_trgm_idx" ON "inbound_reports" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "inbound_reports_body_trgm_idx" ON "inbound_reports" USING GIN ("body" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "pages_title_trgm_idx" ON "pages" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "pages_contentText_trgm_idx" ON "pages" USING GIN ("contentText" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "projects_name_trgm_idx" ON "projects" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "projects_key_trgm_idx" ON "projects" USING GIN ("key" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "projects_description_trgm_idx" ON "projects" USING GIN ("description" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "tasks_title_trgm_idx" ON "tasks" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "tasks_description_trgm_idx" ON "tasks" USING GIN ("description" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "users_name_trgm_idx" ON "users" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "users_email_trgm_idx" ON "users" USING GIN ("email" gin_trgm_ops);


-- 데이터베이스 행 제목(TITLE 셀) 검색용 표현식 인덱스 — Prisma 스키마로 표현할 수 없어 SQL 로만 관리한다
CREATE INDEX "database_cells_value_text_trgm_idx" ON "database_cells" USING GIN ((value #>> '{}') gin_trgm_ops);
