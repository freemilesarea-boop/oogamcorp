-- CreateEnum
CREATE TYPE "AutomationRunStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCESS', 'FAILED');

-- CreateTable
CREATE TABLE "automation_rules" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(1000),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "ownerId" UUID NOT NULL,
    "triggerType" VARCHAR(60) NOT NULL,
    "triggerConfig" JSONB NOT NULL DEFAULT '{}',
    "conditions" JSONB NOT NULL DEFAULT '[]',
    "actions" JSONB NOT NULL DEFAULT '[]',
    "webhookSecretSealed" TEXT,
    "pausedReason" VARCHAR(40),
    "pausedAt" TIMESTAMP(3),
    "nextScheduledAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "runCount" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "automation_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_runs" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "ruleId" UUID NOT NULL,
    "status" "AutomationRunStatus" NOT NULL DEFAULT 'PENDING',
    "eventType" VARCHAR(60) NOT NULL,
    "eventKey" VARCHAR(200),
    "input" JSONB NOT NULL DEFAULT '{}',
    "depth" INTEGER NOT NULL DEFAULT 0,
    "actorUserId" UUID,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "actionResults" JSONB NOT NULL DEFAULT '[]',
    "error" VARCHAR(1000),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automation_rules_organizationId_triggerType_enabled_deleted_idx" ON "automation_rules"("organizationId", "triggerType", "enabled", "deletedAt");

-- CreateIndex
CREATE INDEX "automation_rules_triggerType_enabled_nextScheduledAt_idx" ON "automation_rules"("triggerType", "enabled", "nextScheduledAt");

-- CreateIndex
CREATE INDEX "automation_runs_ruleId_createdAt_idx" ON "automation_runs"("ruleId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "automation_runs_status_nextAttemptAt_idx" ON "automation_runs"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "automation_runs_createdAt_idx" ON "automation_runs"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "automation_runs_ruleId_eventKey_key" ON "automation_runs"("ruleId", "eventKey");

-- AddForeignKey
ALTER TABLE "automation_runs" ADD CONSTRAINT "automation_runs_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "automation_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 권한 (12단계: 업무 자동화) — 열람: OWNER·EXECUTIVE·MANAGER / 관리: OWNER·EXECUTIVE
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'automations.read', 'automations', '업무 자동화 규칙·실행 기록 열람', false, now()),
  (gen_random_uuid(), 'automations.manage', 'automations', '업무 자동화 규칙 만들기·편집', false, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON (p."key" = 'automations.read' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER'))
                     OR (p."key" = 'automations.manage' AND r."key" IN ('OWNER', 'EXECUTIVE'))
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
