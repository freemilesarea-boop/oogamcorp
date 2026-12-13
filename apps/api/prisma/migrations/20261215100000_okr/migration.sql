-- 11단계: 목표·성과 관리(OKR) — 주기·목표·핵심 결과·체크인·업무 연결
-- 검색용 pg_trgm GIN 인덱스가 있으므로 10단계 검색 마이그레이션과 같이 search_path 뒤에 public, extensions 를 덧붙인다.
SELECT set_config('search_path', current_setting('search_path') || ', public, extensions', false);

-- CreateEnum
CREATE TYPE "GoalCycleStatus" AS ENUM ('PLANNING', 'ACTIVE', 'CLOSED');

-- CreateEnum
CREATE TYPE "ObjectiveLevel" AS ENUM ('COMPANY', 'TEAM', 'PERSONAL');

-- CreateEnum
CREATE TYPE "ObjectiveVisibility" AS ENUM ('PUBLIC', 'TEAM', 'PRIVATE');

-- CreateEnum
CREATE TYPE "ObjectiveStatus" AS ENUM ('ON_TRACK', 'AT_RISK', 'OFF_TRACK', 'DONE', 'CANCELED');

-- CreateEnum
CREATE TYPE "KeyResultMetric" AS ENUM ('NUMBER', 'PERCENT', 'CURRENCY', 'BOOLEAN', 'MILESTONE', 'LINKED_TASKS');

-- CreateTable
CREATE TABLE "goal_cycles" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "status" "GoalCycleStatus" NOT NULL DEFAULT 'PLANNING',
    "closedAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "goal_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "objectives" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "cycleId" UUID NOT NULL,
    "level" "ObjectiveLevel" NOT NULL,
    "ownerId" UUID NOT NULL,
    "departmentId" UUID,
    "parentId" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "visibility" "ObjectiveVisibility" NOT NULL DEFAULT 'PUBLIC',
    "status" "ObjectiveStatus" NOT NULL DEFAULT 'ON_TRACK',
    "statusManual" BOOLEAN NOT NULL DEFAULT false,
    "copiedFromId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "objectives_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_results" (
    "id" UUID NOT NULL,
    "objectiveId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "metricType" "KeyResultMetric" NOT NULL DEFAULT 'NUMBER',
    "startValue" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "targetValue" DECIMAL(18,4) NOT NULL DEFAULT 100,
    "currentValue" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "unit" TEXT,
    "ownerId" UUID NOT NULL,
    "weight" INTEGER NOT NULL DEFAULT 1,
    "dueDate" DATE,
    "position" INTEGER NOT NULL DEFAULT 0,
    "lastCheckInAt" TIMESTAMP(3),
    "remindedWeekOf" DATE,
    "copiedFromId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "key_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_result_check_ins" (
    "id" UUID NOT NULL,
    "keyResultId" UUID NOT NULL,
    "value" DECIMAL(18,4) NOT NULL,
    "progress" DECIMAL(7,4) NOT NULL,
    "confidence" INTEGER NOT NULL,
    "comment" TEXT,
    "authorId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "key_result_check_ins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "key_result_links" (
    "id" UUID NOT NULL,
    "keyResultId" UUID NOT NULL,
    "taskId" UUID,
    "projectId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "key_result_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "goal_cycles_organizationId_status_idx" ON "goal_cycles"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "goal_cycles_organizationId_name_key" ON "goal_cycles"("organizationId", "name");

-- CreateIndex
CREATE INDEX "objectives_organizationId_cycleId_level_deletedAt_idx" ON "objectives"("organizationId", "cycleId", "level", "deletedAt");

-- CreateIndex
CREATE INDEX "objectives_ownerId_idx" ON "objectives"("ownerId");

-- CreateIndex
CREATE INDEX "objectives_departmentId_idx" ON "objectives"("departmentId");

-- CreateIndex
CREATE INDEX "objectives_parentId_idx" ON "objectives"("parentId");

-- CreateIndex
CREATE INDEX "objectives_title_trgm_idx" ON "objectives" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "objectives_description_trgm_idx" ON "objectives" USING GIN ("description" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "objectives_cycleId_copiedFromId_key" ON "objectives"("cycleId", "copiedFromId");

-- CreateIndex
CREATE INDEX "key_results_objectiveId_deletedAt_idx" ON "key_results"("objectiveId", "deletedAt");

-- CreateIndex
CREATE INDEX "key_results_ownerId_idx" ON "key_results"("ownerId");

-- CreateIndex
CREATE INDEX "key_result_check_ins_keyResultId_createdAt_idx" ON "key_result_check_ins"("keyResultId", "createdAt");

-- CreateIndex
CREATE INDEX "key_result_links_taskId_idx" ON "key_result_links"("taskId");

-- CreateIndex
CREATE INDEX "key_result_links_projectId_idx" ON "key_result_links"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "key_result_links_keyResultId_taskId_key" ON "key_result_links"("keyResultId", "taskId");

-- CreateIndex
CREATE UNIQUE INDEX "key_result_links_keyResultId_projectId_key" ON "key_result_links"("keyResultId", "projectId");

-- AddForeignKey
ALTER TABLE "objectives" ADD CONSTRAINT "objectives_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "goal_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "objectives" ADD CONSTRAINT "objectives_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "objectives"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_results" ADD CONSTRAINT "key_results_objectiveId_fkey" FOREIGN KEY ("objectiveId") REFERENCES "objectives"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_result_check_ins" ADD CONSTRAINT "key_result_check_ins_keyResultId_fkey" FOREIGN KEY ("keyResultId") REFERENCES "key_results"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "key_result_links" ADD CONSTRAINT "key_result_links_keyResultId_fkey" FOREIGN KEY ("keyResultId") REFERENCES "key_results"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'goals.read', 'goals', '목표(OKR) 열람·내 목표 작성', false, now()),
  (gen_random_uuid(), 'goals.manage', 'goals', '목표 주기·회사 목표 관리(전체 목표 열람)', false, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON (p."key" = 'goals.read' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE', 'GUEST'))
                     OR (p."key" = 'goals.manage' AND r."key" IN ('OWNER', 'EXECUTIVE'))
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
