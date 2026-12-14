-- CreateEnum
CREATE TYPE "ReviewCycleType" AS ENUM ('QUARTERLY', 'HALF_YEARLY', 'ANNUAL', 'ADHOC');

-- CreateEnum
CREATE TYPE "ReviewCycleStatus" AS ENUM ('DRAFT', 'SELF', 'PEER', 'MANAGER', 'CALIBRATION', 'RELEASED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ReviewKind" AS ENUM ('SELF', 'PEER', 'MANAGER');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('DRAFT', 'SUBMITTED');

-- CreateEnum
CREATE TYPE "PeerNominationStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "FeedbackKind" AS ENUM ('PRAISE', 'FEEDBACK');

-- CreateEnum
CREATE TYPE "FeedbackRequestStatus" AS ENUM ('OPEN', 'ANSWERED', 'DECLINED');

-- CreateTable
CREATE TABLE "review_templates" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" VARCHAR(2000),
    "ratingLabels" JSONB NOT NULL,
    "sections" JSONB NOT NULL,
    "createdById" UUID NOT NULL,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_cycles" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "type" "ReviewCycleType" NOT NULL DEFAULT 'QUARTERLY',
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "status" "ReviewCycleStatus" NOT NULL DEFAULT 'DRAFT',
    "peerEnabled" BOOLEAN NOT NULL DEFAULT true,
    "calibrationEnabled" BOOLEAN NOT NULL DEFAULT true,
    "showPeerTextWhenFew" BOOLEAN NOT NULL DEFAULT false,
    "templateId" UUID,
    "templateSnapshot" JSONB NOT NULL,
    "selfDueDate" DATE,
    "peerDueDate" DATE,
    "managerDueDate" DATE,
    "calibrationDueDate" DATE,
    "participantFilter" JSONB,
    "stageStartedAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_participants" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "cycleId" UUID NOT NULL,
    "revieweeId" UUID NOT NULL,
    "reviewerId" UUID,
    "departmentId" UUID,
    "departmentName" TEXT,
    "finalRating" INTEGER,
    "calibrationReason" VARCHAR(1000),
    "calibratedById" UUID,
    "calibratedAt" TIMESTAMP(3),
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgeComment" VARCHAR(2000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "participantId" UUID NOT NULL,
    "kind" "ReviewKind" NOT NULL,
    "authorId" UUID NOT NULL,
    "status" "ReviewStatus" NOT NULL DEFAULT 'DRAFT',
    "answers" JSONB NOT NULL DEFAULT '{}',
    "overallRating" INTEGER,
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_peer_nominations" (
    "id" UUID NOT NULL,
    "participantId" UUID NOT NULL,
    "peerId" UUID NOT NULL,
    "nominatedById" UUID NOT NULL,
    "status" "PeerNominationStatus" NOT NULL DEFAULT 'PROPOSED',
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_peer_nominations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_reminders" (
    "id" UUID NOT NULL,
    "cycleId" UUID NOT NULL,
    "stage" "ReviewCycleStatus" NOT NULL,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedbacks" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "fromId" UUID NOT NULL,
    "toId" UUID NOT NULL,
    "kind" "FeedbackKind" NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "requestId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "feedbacks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedback_requests" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "requesterId" UUID NOT NULL,
    "recipientId" UUID NOT NULL,
    "message" VARCHAR(1000),
    "status" "FeedbackRequestStatus" NOT NULL DEFAULT 'OPEN',
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feedback_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "one_on_ones" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "managerId" UUID NOT NULL,
    "reportId" UUID NOT NULL,
    "meetingDate" DATE NOT NULL,
    "agenda" VARCHAR(10000) NOT NULL DEFAULT '',
    "notes" VARCHAR(20000) NOT NULL DEFAULT '',
    "createdById" UUID NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "one_on_ones_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "review_templates_organizationId_archivedAt_idx" ON "review_templates"("organizationId", "archivedAt");

-- CreateIndex
CREATE INDEX "review_cycles_organizationId_status_idx" ON "review_cycles"("organizationId", "status");

-- CreateIndex
CREATE INDEX "review_cycles_templateId_idx" ON "review_cycles"("templateId");

-- CreateIndex
CREATE INDEX "review_participants_organizationId_revieweeId_idx" ON "review_participants"("organizationId", "revieweeId");

-- CreateIndex
CREATE INDEX "review_participants_reviewerId_idx" ON "review_participants"("reviewerId");

-- CreateIndex
CREATE UNIQUE INDEX "review_participants_cycleId_revieweeId_key" ON "review_participants"("cycleId", "revieweeId");

-- CreateIndex
CREATE INDEX "reviews_authorId_idx" ON "reviews"("authorId");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_participantId_kind_authorId_key" ON "reviews"("participantId", "kind", "authorId");

-- CreateIndex
CREATE INDEX "review_peer_nominations_peerId_idx" ON "review_peer_nominations"("peerId");

-- CreateIndex
CREATE UNIQUE INDEX "review_peer_nominations_participantId_peerId_key" ON "review_peer_nominations"("participantId", "peerId");

-- CreateIndex
CREATE UNIQUE INDEX "review_reminders_cycleId_stage_kind_key" ON "review_reminders"("cycleId", "stage", "kind");

-- CreateIndex
CREATE INDEX "feedbacks_organizationId_toId_createdAt_idx" ON "feedbacks"("organizationId", "toId", "createdAt");

-- CreateIndex
CREATE INDEX "feedbacks_organizationId_fromId_createdAt_idx" ON "feedbacks"("organizationId", "fromId", "createdAt");

-- CreateIndex
CREATE INDEX "feedbacks_organizationId_kind_createdAt_idx" ON "feedbacks"("organizationId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "feedback_requests_organizationId_recipientId_status_idx" ON "feedback_requests"("organizationId", "recipientId", "status");

-- CreateIndex
CREATE INDEX "feedback_requests_organizationId_requesterId_idx" ON "feedback_requests"("organizationId", "requesterId");

-- CreateIndex
CREATE INDEX "one_on_ones_organizationId_managerId_reportId_meetingDate_idx" ON "one_on_ones"("organizationId", "managerId", "reportId", "meetingDate");

-- CreateIndex
CREATE INDEX "one_on_ones_reportId_idx" ON "one_on_ones"("reportId");

-- AddForeignKey
ALTER TABLE "review_cycles" ADD CONSTRAINT "review_cycles_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "review_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_participants" ADD CONSTRAINT "review_participants_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "review_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "review_participants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_peer_nominations" ADD CONSTRAINT "review_peer_nominations_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "review_participants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_reminders" ADD CONSTRAINT "review_reminders_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "review_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 등급은 1~5
ALTER TABLE "review_participants" ADD CONSTRAINT "review_participants_finalRating_check" CHECK ("finalRating" IS NULL OR "finalRating" BETWEEN 1 AND 5);
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_overallRating_check" CHECK ("overallRating" IS NULL OR "overallRating" BETWEEN 1 AND 5);
-- 자기 자신에게 피드백·1:1 금지
ALTER TABLE "feedbacks" ADD CONSTRAINT "feedbacks_not_self_check" CHECK ("fromId" <> "toId");
ALTER TABLE "one_on_ones" ADD CONSTRAINT "one_on_ones_not_self_check" CHECK ("managerId" <> "reportId");

-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'reviews.read', 'reviews', '인사평가(내 평가·작성할 평가)·피드백·1:1', false, now()),
  (gen_random_uuid(), 'reviews.manage', 'reviews', '평가 주기·양식 관리, 전체 평가 열람·보정', false, now()),
  (gen_random_uuid(), 'reviews.results', 'reviews', '전 직원 최종 평가 등급 열람·내보내기', true, now())
ON CONFLICT ("key") DO NOTHING;
INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON (p."key" = 'reviews.read' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE'))
                     OR (p."key" IN ('reviews.manage', 'reviews.results') AND r."key" IN ('OWNER', 'EXECUTIVE'))
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
