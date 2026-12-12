-- CreateEnum
CREATE TYPE "PayrollRunStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "ChecklistKind" AS ENUM ('ONBOARDING', 'OFFBOARDING');

-- CreateEnum
CREATE TYPE "CertificateType" AS ENUM ('EMPLOYMENT', 'CAREER');

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "payDate" DATE NOT NULL,
    "status" "PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "publishedById" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslips" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "items" JSONB NOT NULL DEFAULT '[]',
    "grossPay" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalDeduction" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netPay" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "workDays" INTEGER,
    "workMinutes" INTEGER,
    "overtimeMinutes" INTEGER,
    "nightMinutes" INTEGER,
    "holidayMinutes" INTEGER,
    "memo" TEXT,
    "viewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checklist_templates" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" "ChecklistKind" NOT NULL,
    "name" TEXT NOT NULL,
    "items" JSONB NOT NULL DEFAULT '[]',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "checklist_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_checklists" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" "ChecklistKind" NOT NULL,
    "templateId" UUID,
    "startDate" DATE NOT NULL,
    "completedAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_checklists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_checklist_items" (
    "id" UUID NOT NULL,
    "checklistId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "assigneeId" UUID,
    "dueDate" DATE,
    "doneAt" TIMESTAMP(3),
    "doneById" UUID,
    "order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "employee_checklist_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certificate_issues" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" "CertificateType" NOT NULL,
    "purpose" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "issuedById" UUID NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "certificate_issues_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_organizationId_month_key" ON "payroll_runs"("organizationId", "month");

-- CreateIndex
CREATE INDEX "payslips_userId_idx" ON "payslips"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_runId_userId_key" ON "payslips"("runId", "userId");

-- CreateIndex
CREATE INDEX "checklist_templates_organizationId_kind_idx" ON "checklist_templates"("organizationId", "kind");

-- CreateIndex
CREATE INDEX "employee_checklists_organizationId_completedAt_idx" ON "employee_checklists"("organizationId", "completedAt");

-- CreateIndex
CREATE INDEX "employee_checklists_userId_idx" ON "employee_checklists"("userId");

-- CreateIndex
CREATE INDEX "employee_checklists_templateId_idx" ON "employee_checklists"("templateId");

-- CreateIndex
CREATE INDEX "employee_checklist_items_checklistId_order_idx" ON "employee_checklist_items"("checklistId", "order");

-- CreateIndex
CREATE INDEX "employee_checklist_items_assigneeId_doneAt_idx" ON "employee_checklist_items"("assigneeId", "doneAt");

-- CreateIndex
CREATE INDEX "certificate_issues_organizationId_issuedAt_idx" ON "certificate_issues"("organizationId", "issuedAt");

-- CreateIndex
CREATE INDEX "certificate_issues_userId_idx" ON "certificate_issues"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "certificate_issues_organizationId_number_key" ON "certificate_issues"("organizationId", "number");

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_runId_fkey" FOREIGN KEY ("runId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_checklists" ADD CONSTRAINT "employee_checklists_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "checklist_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_checklist_items" ADD CONSTRAINT "employee_checklist_items_checklistId_fkey" FOREIGN KEY ("checklistId") REFERENCES "employee_checklists"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀). 급여명세서는 대표(OWNER)만 기본 부여
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'payroll.manage', 'payroll', '급여명세서 작성·발행', true, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'payroll.manage' AND r."key" IN ('OWNER')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
