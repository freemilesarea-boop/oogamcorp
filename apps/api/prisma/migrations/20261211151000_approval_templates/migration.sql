-- AlterTable
ALTER TABLE "approval_requests" ADD COLUMN     "ruleId" UUID,
ADD COLUMN     "templateId" UUID;

-- CreateTable
CREATE TABLE "approval_templates" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" "ApprovalType" NOT NULL DEFAULT 'GENERAL',
    "description" TEXT,
    "titleTemplate" TEXT,
    "bodyTemplate" TEXT NOT NULL DEFAULT '',
    "amountRequired" BOOLEAN NOT NULL DEFAULT false,
    "defaultApproverIds" UUID[] DEFAULT ARRAY[]::UUID[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "approval_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_rules" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "type" "ApprovalType" NOT NULL,
    "minAmount" DECIMAL(18,2),
    "maxAmount" DECIMAL(18,2),
    "departmentId" UUID,
    "steps" JSONB NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "priority" INTEGER NOT NULL DEFAULT 100,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "approval_rules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "approval_templates_organizationId_isActive_idx" ON "approval_templates"("organizationId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "approval_templates_organizationId_name_key" ON "approval_templates"("organizationId", "name");

-- CreateIndex
CREATE INDEX "approval_rules_organizationId_type_isActive_idx" ON "approval_rules"("organizationId", "type", "isActive");

-- CreateIndex
CREATE INDEX "approval_rules_departmentId_idx" ON "approval_rules"("departmentId");

-- CreateIndex
CREATE INDEX "approval_requests_templateId_idx" ON "approval_requests"("templateId");

-- CreateIndex
CREATE INDEX "approval_requests_ruleId_idx" ON "approval_requests"("ruleId");

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "approval_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "approval_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'approvals.manage', 'approvals', '결재 양식·전결 규정 관리', false, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'approvals.manage' AND r."key" IN ('OWNER', 'EXECUTIVE')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
