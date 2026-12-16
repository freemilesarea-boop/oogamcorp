-- 16단계: 주간·월간 업무 보고
-- CreateEnum
CREATE TYPE "WorkReportPeriod" AS ENUM ('WEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "WorkReportStatus" AS ENUM ('DRAFT', 'SUBMITTED');

-- CreateEnum
CREATE TYPE "WorkMetricDirection" AS ENUM ('HIGHER', 'LOWER');

-- AlterEnum
ALTER TYPE "EntityType" ADD VALUE 'WORK_REPORT';

-- CreateTable
CREATE TABLE "work_reports" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "period" "WorkReportPeriod" NOT NULL,
    "periodStart" DATE NOT NULL,
    "status" "WorkReportStatus" NOT NULL DEFAULT 'DRAFT',
    "title" TEXT,
    "summary" TEXT NOT NULL DEFAULT '',
    "issues" TEXT NOT NULL DEFAULT '',
    "nextPlan" TEXT NOT NULL DEFAULT '',
    "links" JSONB NOT NULL DEFAULT '[]',
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "work_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_report_items" (
    "id" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "metricName" TEXT,
    "unit" TEXT,
    "value" DECIMAL(18,4),
    "prevValue" DECIMAL(18,4),
    "changePct" DECIMAL(9,2),
    "direction" "WorkMetricDirection" NOT NULL DEFAULT 'HIGHER',
    "links" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "work_report_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_report_comments" (
    "id" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "work_report_comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "work_reports_organizationId_period_periodStart_idx" ON "work_reports"("organizationId", "period", "periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "work_reports_authorId_period_periodStart_key" ON "work_reports"("authorId", "period", "periodStart");

-- CreateIndex
CREATE INDEX "work_report_items_reportId_position_idx" ON "work_report_items"("reportId", "position");

-- CreateIndex
CREATE INDEX "work_report_comments_reportId_createdAt_idx" ON "work_report_comments"("reportId", "createdAt");

-- AddForeignKey
ALTER TABLE "work_reports" ADD CONSTRAINT "work_reports_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_report_items" ADD CONSTRAINT "work_report_items_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "work_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_report_comments" ADD CONSTRAINT "work_report_comments_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "work_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_report_comments" ADD CONSTRAINT "work_report_comments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'workreports.write', 'workreports', '업무 보고(주간·월간) 작성', false, now()),
  (gen_random_uuid(), 'workreports.read_all', 'workreports', '전체 업무 보고 열람·코멘트', false, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'workreports.write' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'workreports.read_all' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
