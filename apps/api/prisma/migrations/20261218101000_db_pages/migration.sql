
-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DbPropertyType" ADD VALUE 'STATUS';
ALTER TYPE "DbPropertyType" ADD VALUE 'CREATED_TIME';
ALTER TYPE "DbPropertyType" ADD VALUE 'LAST_EDITED_TIME';
ALTER TYPE "DbPropertyType" ADD VALUE 'CREATED_BY';
ALTER TYPE "DbPropertyType" ADD VALUE 'LAST_EDITED_BY';
ALTER TYPE "DbPropertyType" ADD VALUE 'EMAIL';
ALTER TYPE "DbPropertyType" ADD VALUE 'PHONE';
ALTER TYPE "DbPropertyType" ADD VALUE 'UNIQUE_ID';

-- AlterTable
ALTER TABLE "database_rows" ADD COLUMN     "number" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "database_views" ADD COLUMN     "blockId" UUID;

-- AlterTable
ALTER TABLE "databases" ADD COLUMN     "isInline" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "nextRowNumber" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "parentPageId" UUID;

-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "databaseRowId" UUID;

-- CreateTable
CREATE TABLE "database_templates" (
    "id" UUID NOT NULL,
    "databaseId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "icon" TEXT,
    "cells" JSONB NOT NULL DEFAULT '{}',
    "content" JSONB,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "database_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "database_templates_databaseId_position_idx" ON "database_templates"("databaseId", "position");

-- CreateIndex
CREATE INDEX "database_rows_databaseId_number_idx" ON "database_rows"("databaseId", "number");

-- CreateIndex
CREATE INDEX "database_views_databaseId_blockId_idx" ON "database_views"("databaseId", "blockId");

-- CreateIndex
CREATE INDEX "databases_parentPageId_idx" ON "databases"("parentPageId");

-- CreateIndex
CREATE UNIQUE INDEX "pages_databaseRowId_key" ON "pages"("databaseRowId");

-- AddForeignKey
ALTER TABLE "pages" ADD CONSTRAINT "pages_databaseRowId_fkey" FOREIGN KEY ("databaseRowId") REFERENCES "database_rows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "databases" ADD CONSTRAINT "databases_parentPageId_fkey" FOREIGN KEY ("parentPageId") REFERENCES "pages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "database_templates" ADD CONSTRAINT "database_templates_databaseId_fkey" FOREIGN KEY ("databaseId") REFERENCES "databases"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ───────── 데이터 이전: 기존 행에 데이터베이스별 행 번호(생성 순) 부여, 다음 번호 갱신 ─────────
UPDATE "database_rows" r SET "number" = n.rn
FROM (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY "databaseId" ORDER BY "createdAt", "position", id) AS rn
  FROM "database_rows"
) n
WHERE r.id = n.id;

UPDATE "databases" d SET "nextRowNumber" = COALESCE((SELECT MAX("number") FROM "database_rows" r WHERE r."databaseId" = d.id), 0) + 1;
