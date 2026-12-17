-- CreateTable
CREATE TABLE "revenue_entries" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "product" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "refundAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL,
    "canceledAt" TIMESTAMP(3),
    "payappMulNo" TEXT,
    "sourceUpdatedAt" TIMESTAMP(3),
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "revenue_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "revenue_source_syncs" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastError" TEXT,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "revenue_source_syncs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "revenue_entries_organizationId_paidAt_idx" ON "revenue_entries"("organizationId", "paidAt");

-- CreateIndex
CREATE UNIQUE INDEX "revenue_entries_organizationId_source_externalId_key" ON "revenue_entries"("organizationId", "source", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "revenue_source_syncs_organizationId_source_key" ON "revenue_source_syncs"("organizationId", "source");

