-- 17단계: 회의록
-- CreateEnum
CREATE TYPE "MeetingNoteStatus" AS ENUM ('DRAFT', 'SHARED');

-- CreateEnum
CREATE TYPE "MeetingVisibility" AS ENUM ('ATTENDEES', 'COMPANY');

-- AlterEnum
ALTER TYPE "EntityType" ADD VALUE 'MEETING_NOTE';

-- CreateTable
CREATE TABLE "meeting_notes" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "meetingAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3),
    "location" TEXT,
    "eventId" UUID,
    "visibility" "MeetingVisibility" NOT NULL DEFAULT 'ATTENDEES',
    "status" "MeetingNoteStatus" NOT NULL DEFAULT 'DRAFT',
    "externalAttendees" TEXT NOT NULL DEFAULT '',
    "agenda" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "decisions" TEXT NOT NULL DEFAULT '',
    "links" JSONB NOT NULL DEFAULT '[]',
    "createdById" UUID NOT NULL,
    "sharedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "meeting_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meeting_attendees" (
    "id" UUID NOT NULL,
    "noteId" UUID NOT NULL,
    "userId" UUID NOT NULL,

    CONSTRAINT "meeting_attendees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "meeting_action_items" (
    "id" UUID NOT NULL,
    "noteId" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "text" TEXT NOT NULL,
    "assigneeId" UUID,
    "dueDate" DATE,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "taskId" UUID,

    CONSTRAINT "meeting_action_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "meeting_notes_organizationId_meetingAt_idx" ON "meeting_notes"("organizationId", "meetingAt");

-- CreateIndex
CREATE INDEX "meeting_notes_eventId_idx" ON "meeting_notes"("eventId");

-- CreateIndex
CREATE INDEX "meeting_attendees_userId_idx" ON "meeting_attendees"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "meeting_attendees_noteId_userId_key" ON "meeting_attendees"("noteId", "userId");

-- CreateIndex
CREATE INDEX "meeting_action_items_noteId_position_idx" ON "meeting_action_items"("noteId", "position");

-- CreateIndex
CREATE INDEX "meeting_action_items_assigneeId_idx" ON "meeting_action_items"("assigneeId");

-- AddForeignKey
ALTER TABLE "meeting_notes" ADD CONSTRAINT "meeting_notes_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_attendees" ADD CONSTRAINT "meeting_attendees_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "meeting_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_attendees" ADD CONSTRAINT "meeting_attendees_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_action_items" ADD CONSTRAINT "meeting_action_items_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "meeting_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_action_items" ADD CONSTRAINT "meeting_action_items_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'meetings.write', 'meetings', '회의록 작성·열람(참석했거나 전체 공개된 회의록)', false, now()),
  (gen_random_uuid(), 'meetings.read_all', 'meetings', '모든 회의록 열람(참석자 한정 포함)', true, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'meetings.write' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'meetings.read_all' AND r."key" IN ('OWNER')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
