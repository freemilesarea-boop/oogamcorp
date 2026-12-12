-- 11단계: 비품·자산 관리 (분류·자산·지급/반납 이력·점검 기록·만료 알림 기록)


-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('IN_STOCK', 'ASSIGNED', 'IN_REPAIR', 'LOST', 'DISPOSED');

-- CreateEnum
CREATE TYPE "AssetMaintenanceType" AS ENUM ('INSPECTION', 'REPAIR', 'UPGRADE');

-- AlterEnum
ALTER TYPE "EntityType" ADD VALUE 'ASSET';

-- CreateTable
CREATE TABLE "asset_categories" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "usefulLifeMonths" INTEGER NOT NULL DEFAULT 60,
    "isSoftware" BOOLEAN NOT NULL DEFAULT false,
    "fields" JSONB NOT NULL DEFAULT '[]',
    "lastSeq" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "tag" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "serialNumber" TEXT,
    "manufacturer" TEXT,
    "model" TEXT,
    "status" "AssetStatus" NOT NULL DEFAULT 'IN_STOCK',
    "location" TEXT,
    "clientId" UUID,
    "assigneeId" UUID,
    "purchaseDate" DATE,
    "vendor" TEXT,
    "purchaseCost" DECIMAL(18,2),
    "usefulLifeMonths" INTEGER,
    "warrantyEndDate" DATE,
    "licenseExpiryDate" DATE,
    "licenseSeats" INTEGER,
    "nextInspectionDate" DATE,
    "notes" TEXT,
    "customFields" JSONB NOT NULL DEFAULT '{}',
    "statusReason" TEXT,
    "disposedAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_assignments" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "returnedAt" TIMESTAMP(3),
    "returnCondition" TEXT,
    "note" TEXT,
    "returnNote" TEXT,
    "assignedById" UUID NOT NULL,
    "returnedById" UUID,

    CONSTRAINT "asset_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_maintenances" (
    "id" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "type" "AssetMaintenanceType" NOT NULL,
    "cost" DECIMAL(18,2),
    "vendor" TEXT,
    "note" TEXT,
    "nextDueDate" DATE,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_maintenances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_alerts" (
    "id" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "dueDate" DATE NOT NULL,
    "threshold" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "asset_categories_organizationId_code_key" ON "asset_categories"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "asset_categories_organizationId_name_key" ON "asset_categories"("organizationId", "name");

-- CreateIndex
CREATE INDEX "assets_organizationId_status_idx" ON "assets"("organizationId", "status");

-- CreateIndex
CREATE INDEX "assets_organizationId_categoryId_idx" ON "assets"("organizationId", "categoryId");

-- CreateIndex
CREATE INDEX "assets_assigneeId_idx" ON "assets"("assigneeId");

-- CreateIndex
CREATE INDEX "assets_clientId_idx" ON "assets"("clientId");

-- CreateIndex
CREATE UNIQUE INDEX "assets_organizationId_tag_key" ON "assets"("organizationId", "tag");

-- CreateIndex
CREATE INDEX "asset_assignments_assetId_assignedAt_idx" ON "asset_assignments"("assetId", "assignedAt");

-- CreateIndex
CREATE INDEX "asset_assignments_organizationId_userId_returnedAt_idx" ON "asset_assignments"("organizationId", "userId", "returnedAt");

-- CreateIndex
CREATE INDEX "asset_maintenances_assetId_date_idx" ON "asset_maintenances"("assetId", "date");

-- CreateIndex
CREATE INDEX "asset_maintenances_nextDueDate_idx" ON "asset_maintenances"("nextDueDate");

-- CreateIndex
CREATE UNIQUE INDEX "asset_alerts_assetId_kind_dueDate_threshold_key" ON "asset_alerts"("assetId", "kind", "dueDate", "threshold");

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "asset_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_assignments" ADD CONSTRAINT "asset_assignments_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_maintenances" ADD CONSTRAINT "asset_maintenances_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_alerts" ADD CONSTRAINT "asset_alerts_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 자산당 반납되지 않은 지급 기록은 하나만 (동시에 두 명에게 지급하는 경쟁 상태를 DB 에서 막는다)
CREATE UNIQUE INDEX "asset_assignments_open_key" ON "asset_assignments"("assetId") WHERE "returnedAt" IS NULL;

-- 현재 사용자는 '지급 중' 상태에서만 (상태와 사용자 불일치 방지)
ALTER TABLE "assets" ADD CONSTRAINT "assets_assignee_status_check" CHECK (("status" = 'ASSIGNED') = ("assigneeId" IS NOT NULL));

-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'assets.read', 'assets', '비품·자산 열람', false, now()),
  (gen_random_uuid(), 'assets.manage', 'assets', '비품·자산 등록/지급·반납/폐기', false, now()),
  (gen_random_uuid(), 'assets.cost', 'assets', '자산 구입가·감가상각 열람', true, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON (p."key" = 'assets.read' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER'))
                     OR (p."key" IN ('assets.manage', 'assets.cost') AND r."key" IN ('OWNER', 'EXECUTIVE'))
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
