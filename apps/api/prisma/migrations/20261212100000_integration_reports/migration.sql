-- CreateEnum
CREATE TYPE "ReportSeverity" AS ENUM ('INFO', 'SUCCESS', 'WARNING', 'ERROR');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'REPORT';

-- CreateTable
CREATE TABLE "integration_tokens" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "defaultSource" TEXT,
    "createdById" UUID NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integration_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbound_reports" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "tokenId" UUID,
    "source" TEXT NOT NULL,
    "kind" TEXT,
    "severity" "ReportSeverity" NOT NULL DEFAULT 'INFO',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "link" TEXT,
    "dedupeKey" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inbound_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "integration_tokens_tokenHash_key" ON "integration_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "integration_tokens_organizationId_createdAt_idx" ON "integration_tokens"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "inbound_reports_organizationId_createdAt_idx" ON "inbound_reports"("organizationId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "inbound_reports_organizationId_source_idx" ON "inbound_reports"("organizationId", "source");

-- CreateIndex
CREATE INDEX "inbound_reports_organizationId_dedupeKey_idx" ON "inbound_reports"("organizationId", "dedupeKey");

-- CreateIndex
CREATE INDEX "inbound_reports_tokenId_idx" ON "inbound_reports"("tokenId");

-- AddForeignKey
ALTER TABLE "inbound_reports" ADD CONSTRAINT "inbound_reports_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "integration_tokens"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- 참고: NotificationType 'REPORT' 값은 이 마이그레이션 안에서 사용하지 않는다 (ADD VALUE 는 같은 트랜잭션에서 쓸 수 없음)

-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'reports.read', 'reports', '받은 리포트 열람', true, now()),
  (gen_random_uuid(), 'integrations.manage', 'settings', '외부 연동 토큰 관리', true, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'reports.read' AND r."key" IN ('OWNER', 'EXECUTIVE')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'integrations.manage' AND r."key" IN ('OWNER')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
