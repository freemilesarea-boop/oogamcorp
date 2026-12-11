-- CreateEnum
CREATE TYPE "LeavePromotionKind" AS ENUM ('NOTICE', 'PLAN', 'DESIGNATION');

-- CreateTable
CREATE TABLE "leave_promotions" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "round" INTEGER NOT NULL,
    "kind" "LeavePromotionKind" NOT NULL,
    "unusedDays" DECIMAL(5,2) NOT NULL,
    "dates" DATE[],
    "memo" TEXT,
    "dueDate" DATE,
    "createdById" UUID,
    "deliveredAt" TIMESTAMP(3),
    "sourceKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_promotions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_month_closes" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "month" TEXT NOT NULL,
    "closed" BOOLEAN NOT NULL DEFAULT true,
    "closedAt" TIMESTAMP(3) NOT NULL,
    "closedById" UUID NOT NULL,
    "reopenedAt" TIMESTAMP(3),
    "reopenedById" UUID,
    "reopenReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_month_closes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leave_promotions_organizationId_year_round_idx" ON "leave_promotions"("organizationId", "year", "round");

-- CreateIndex
CREATE UNIQUE INDEX "leave_promotions_userId_sourceKey_key" ON "leave_promotions"("userId", "sourceKey");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_month_closes_organizationId_month_key" ON "attendance_month_closes"("organizationId", "month");

-- AddForeignKey
ALTER TABLE "leave_promotions" ADD CONSTRAINT "leave_promotions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

