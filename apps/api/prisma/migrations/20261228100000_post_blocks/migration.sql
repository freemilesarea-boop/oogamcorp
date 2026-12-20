-- 채용 공고·뉴스 상세 페이지 블록(HTML 포함)·기본 구성 요소 숨김
ALTER TABLE "website_posts" ADD COLUMN "content" JSONB NOT NULL DEFAULT '{}';
