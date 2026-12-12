-- 9단계: 거래처·계약 관리 (CRM)

-- CreateEnum
CREATE TYPE "ClientKind" AS ENUM ('STORE', 'FRANCHISE_HQ', 'PARTNER', 'VENDOR', 'INDIVIDUAL', 'OTHER');

-- CreateEnum
CREATE TYPE "ClientStatus" AS ENUM ('LEAD', 'ACTIVE', 'PAUSED', 'ENDED');

-- CreateEnum
CREATE TYPE "ClientActivityKind" AS ENUM ('CALL', 'MEETING', 'EMAIL', 'NOTE', 'VISIT');

-- CreateEnum
CREATE TYPE "ContractStatus" AS ENUM ('DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED');

-- CreateEnum
CREATE TYPE "BillingCycle" AS ENUM ('ONE_TIME', 'MONTHLY', 'QUARTERLY', 'YEARLY');

-- AlterEnum
ALTER TYPE "EntityType" ADD VALUE 'CONTRACT';

-- AlterTable
ALTER TABLE "financial_transactions" ADD COLUMN     "clientId" UUID;

-- CreateTable
CREATE TABLE "clients" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "ClientKind" NOT NULL DEFAULT 'STORE',
    "status" "ClientStatus" NOT NULL DEFAULT 'ACTIVE',
    "businessNumber" TEXT,
    "representative" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "website" TEXT,
    "businessUnitId" UUID,
    "ownerId" UUID,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "memo" TEXT,
    "parentId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_contacts" (
    "id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "memo" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "client_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_activities" (
    "id" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "kind" "ClientActivityKind" NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "summary" TEXT NOT NULL,
    "authorId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contracts" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "clientId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "number" TEXT,
    "status" "ContractStatus" NOT NULL DEFAULT 'DRAFT',
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "autoRenew" BOOLEAN NOT NULL DEFAULT false,
    "noticeDays" INTEGER NOT NULL DEFAULT 30,
    "amount" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'KRW',
    "billingCycle" "BillingCycle",
    "businessUnitId" UUID,
    "ownerId" UUID,
    "memo" TEXT,
    "renewalNotifiedFor" DATE,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "contracts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clients_organizationId_deletedAt_name_idx" ON "clients"("organizationId", "deletedAt", "name");

-- CreateIndex
CREATE INDEX "clients_organizationId_businessNumber_idx" ON "clients"("organizationId", "businessNumber");

-- CreateIndex
CREATE INDEX "clients_parentId_idx" ON "clients"("parentId");

-- CreateIndex
CREATE INDEX "clients_businessUnitId_idx" ON "clients"("businessUnitId");

-- CreateIndex
CREATE INDEX "clients_ownerId_idx" ON "clients"("ownerId");

-- CreateIndex
CREATE INDEX "client_contacts_clientId_idx" ON "client_contacts"("clientId");

-- CreateIndex
CREATE INDEX "client_activities_clientId_occurredAt_idx" ON "client_activities"("clientId", "occurredAt" DESC);

-- CreateIndex
CREATE INDEX "contracts_organizationId_deletedAt_status_endDate_idx" ON "contracts"("organizationId", "deletedAt", "status", "endDate");

-- CreateIndex
CREATE INDEX "contracts_clientId_idx" ON "contracts"("clientId");

-- CreateIndex
CREATE INDEX "contracts_businessUnitId_idx" ON "contracts"("businessUnitId");

-- CreateIndex
CREATE INDEX "contracts_ownerId_idx" ON "contracts"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "contracts_organizationId_number_key" ON "contracts"("organizationId", "number");

-- CreateIndex
CREATE INDEX "financial_transactions_clientId_idx" ON "financial_transactions"("clientId");

-- AddForeignKey
ALTER TABLE "financial_transactions" ADD CONSTRAINT "financial_transactions_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_contacts" ADD CONSTRAINT "client_contacts_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_activities" ADD CONSTRAINT "client_activities_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_businessUnitId_fkey" FOREIGN KEY ("businessUnitId") REFERENCES "business_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;



-- 사업자등록번호는 조직 안에서 고유 (삭제되지 않은 거래처 기준). Prisma 스키마로 표현할 수 없는 부분 고유 인덱스 — 서비스에서도 같은 규칙을 검사한다
CREATE UNIQUE INDEX "clients_organizationId_businessNumber_active_key" ON "clients"("organizationId", "businessNumber")
  WHERE "businessNumber" IS NOT NULL AND "deletedAt" IS NULL;

-- 참고: EntityType 'CONTRACT' 값은 이 마이그레이션 안에서 사용하지 않는다 (ADD VALUE 는 같은 트랜잭션에서 쓸 수 없음)

-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'crm.read', 'crm', '거래처·계약 열람', false, now()),
  (gen_random_uuid(), 'crm.write', 'crm', '거래처·계약 등록/편집', false, now()),
  (gen_random_uuid(), 'crm.contracts.amount', 'crm', '계약 금액 열람', true, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" IN ('crm.read', 'crm.write') AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'crm.contracts.amount' AND r."key" IN ('OWNER', 'EXECUTIVE')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
