-- CreateEnum
CREATE TYPE "MonitorSource" AS ENUM ('API', 'WEB', 'CRON');

-- CreateEnum
CREATE TYPE "ErrorGroupStatus" AS ENUM ('OPEN', 'RESOLVED', 'IGNORED');

-- CreateEnum
CREATE TYPE "CronRunStatus" AS ENUM ('SUCCESS', 'FAILED');

-- CreateTable
CREATE TABLE "error_groups" (
    "id" UUID NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "source" "MonitorSource" NOT NULL,
    "level" VARCHAR(16) NOT NULL DEFAULT 'error',
    "message" VARCHAR(1000) NOT NULL,
    "route" VARCHAR(300),
    "method" VARCHAR(10),
    "statusCode" INTEGER,
    "status" "ErrorGroupStatus" NOT NULL DEFAULT 'OPEN',
    "occurrences" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastEventAt" TIMESTAMP(3),
    "lastEventId" UUID,
    "lastNotifiedAt" TIMESTAMP(3),
    "statusChangedAt" TIMESTAMP(3),
    "statusChangedById" UUID,

    CONSTRAINT "error_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "error_events" (
    "id" UUID NOT NULL,
    "groupId" UUID NOT NULL,
    "organizationId" UUID,
    "source" "MonitorSource" NOT NULL,
    "level" VARCHAR(16) NOT NULL DEFAULT 'error',
    "message" VARCHAR(1000) NOT NULL,
    "stack" VARCHAR(8192),
    "route" VARCHAR(300),
    "method" VARCHAR(10),
    "statusCode" INTEGER,
    "userId" UUID,
    "requestId" VARCHAR(100),
    "userAgent" VARCHAR(300),
    "fingerprint" VARCHAR(64) NOT NULL,
    "repeats" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "error_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_metrics" (
    "id" UUID NOT NULL,
    "route" VARCHAR(300) NOT NULL,
    "method" VARCHAR(10) NOT NULL,
    "bucket" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "totalMs" INTEGER NOT NULL DEFAULT 0,
    "maxMs" INTEGER NOT NULL DEFAULT 0,
    "slowCount" INTEGER NOT NULL DEFAULT 0,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "request_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cron_runs" (
    "id" UUID NOT NULL,
    "job" VARCHAR(60) NOT NULL,
    "status" "CronRunStatus" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "durationMs" INTEGER NOT NULL,
    "error" VARCHAR(1000),

    CONSTRAINT "cron_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "error_groups_fingerprint_key" ON "error_groups"("fingerprint");

-- CreateIndex
CREATE INDEX "error_groups_status_lastSeenAt_idx" ON "error_groups"("status", "lastSeenAt");

-- CreateIndex
CREATE INDEX "error_groups_lastSeenAt_idx" ON "error_groups"("lastSeenAt");

-- CreateIndex
CREATE INDEX "error_events_groupId_createdAt_idx" ON "error_events"("groupId", "createdAt");

-- CreateIndex
CREATE INDEX "error_events_createdAt_idx" ON "error_events"("createdAt");

-- CreateIndex
CREATE INDEX "request_metrics_bucket_idx" ON "request_metrics"("bucket");

-- CreateIndex
CREATE UNIQUE INDEX "request_metrics_route_method_bucket_key" ON "request_metrics"("route", "method", "bucket");

-- CreateIndex
CREATE INDEX "cron_runs_job_startedAt_idx" ON "cron_runs"("job", "startedAt");

-- CreateIndex
CREATE INDEX "cron_runs_startedAt_idx" ON "cron_runs"("startedAt");

-- AddForeignKey
ALTER TABLE "error_events" ADD CONSTRAINT "error_events_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "error_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'system.monitor', 'settings', '시스템 상태(오류·성능) 모니터링', true, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'system.monitor' AND r."key" IN ('OWNER', 'EXECUTIVE')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
