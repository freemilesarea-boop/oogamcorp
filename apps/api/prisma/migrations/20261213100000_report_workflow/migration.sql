-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('NEW', 'ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED', 'IGNORED');

-- CreateEnum
CREATE TYPE "ReportNoteKind" AS ENUM ('NOTE', 'STATUS', 'ASSIGN', 'TASK');

-- AlterTable
ALTER TABLE "inbound_reports" ADD COLUMN     "assigneeId" UUID,
ADD COLUMN     "resolvedAt" TIMESTAMP(3),
ADD COLUMN     "resolvedById" UUID,
ADD COLUMN     "status" "ReportStatus" NOT NULL DEFAULT 'NEW',
ADD COLUMN     "statusChangedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "inbound_report_notes" (
    "id" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "authorId" UUID,
    "kind" "ReportNoteKind" NOT NULL DEFAULT 'NOTE',
    "body" TEXT NOT NULL,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inbound_report_notes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "inbound_report_notes_reportId_createdAt_idx" ON "inbound_report_notes"("reportId", "createdAt");

-- CreateIndex
CREATE INDEX "inbound_reports_organizationId_status_idx" ON "inbound_reports"("organizationId", "status");

-- CreateIndex
CREATE INDEX "inbound_reports_assigneeId_idx" ON "inbound_reports"("assigneeId");

-- AddForeignKey
ALTER TABLE "inbound_reports" ADD CONSTRAINT "inbound_reports_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbound_report_notes" ADD CONSTRAINT "inbound_report_notes_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "inbound_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 9단계: 받은 리포트 처리(상태·담당자) 권한 — 기본 OWNER·EXECUTIVE (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'reports.manage', 'reports', '받은 리포트 처리(상태·담당자)', true, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'reports.manage' AND r."key" IN ('OWNER', 'EXECUTIVE')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
