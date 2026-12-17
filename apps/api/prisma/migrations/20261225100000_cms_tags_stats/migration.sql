-- 홈 시안 반영: 브랜드 태그, 사업 영역 브랜드 칩, 포트폴리오 성과 숫자
ALTER TABLE "brands" ADD COLUMN "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "business_areas" ADD COLUMN "tags" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "portfolio_items" ADD COLUMN "stats" JSONB NOT NULL DEFAULT '[]';
