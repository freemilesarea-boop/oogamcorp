-- 14단계: 홈페이지 CMS 페이지 빌더 — 브랜드·포트폴리오·사업 영역·게시물 추가 이미지(갤러리)
-- AlterTable
ALTER TABLE "brands" ADD COLUMN     "images" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "business_areas" ADD COLUMN     "images" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "portfolio_items" ADD COLUMN     "images" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "website_posts" ADD COLUMN     "images" JSONB NOT NULL DEFAULT '[]';

