-- CreateEnum
CREATE TYPE "WorkTemplateKind" AS ENUM ('TASK', 'PROJECT');

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "recurrence" JSONB,
ADD COLUMN     "recurrenceDate" DATE,
ADD COLUMN     "recurrenceSourceId" UUID;

-- CreateTable
CREATE TABLE "work_templates" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" "WorkTemplateKind" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "content" JSONB NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "work_templates_organizationId_kind_idx" ON "work_templates"("organizationId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_recurrenceSourceId_recurrenceDate_key" ON "tasks"("recurrenceSourceId", "recurrenceDate");

-- AddForeignKey
ALTER TABLE "work_templates" ADD CONSTRAINT "work_templates_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

