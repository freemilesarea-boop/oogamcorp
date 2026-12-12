-- AlterTable
ALTER TABLE "approval_requests" ADD COLUMN     "ruleSummary" TEXT;

-- AlterTable
ALTER TABLE "approval_rules" ADD COLUMN     "finalApprover" JSONB;

-- CreateTable
CREATE TABLE "business_report_runs" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "summary" JSONB NOT NULL DEFAULT '{}',
    "recipientCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_report_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "business_report_runs_organizationId_kind_period_key" ON "business_report_runs"("organizationId", "kind", "period");

