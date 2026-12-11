-- CreateEnum
CREATE TYPE "EventKind" AS ENUM ('EVENT', 'LEAVE');

-- CreateEnum
CREATE TYPE "CalendarResourceKind" AS ENUM ('ROOM', 'EQUIPMENT');

-- AlterTable
ALTER TABLE "calendar_events" ADD COLUMN     "exdates" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[],
ADD COLUMN     "kind" "EventKind" NOT NULL DEFAULT 'EVENT',
ADD COLUMN     "leaveType" TEXT,
ADD COLUMN     "originalStartAt" TIMESTAMP(3),
ADD COLUMN     "seriesId" UUID;

-- AlterTable
ALTER TABLE "page_updates" ADD COLUMN     "seq" SERIAL NOT NULL;

-- CreateTable
CREATE TABLE "page_favorites" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "pageId" UUID NOT NULL,
    "position" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_favorites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_visits" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "pageId" UUID NOT NULL,
    "visitedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_mentions" (
    "id" UUID NOT NULL,
    "pageId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_mentions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_links" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "targetId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "calendar_resources" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "kind" "CalendarResourceKind" NOT NULL DEFAULT 'ROOM',
    "name" TEXT NOT NULL,
    "location" TEXT,
    "capacity" INTEGER,
    "description" TEXT,
    "color" TEXT,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3),

    CONSTRAINT "calendar_resources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_resources" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "resourceId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_resources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "page_favorites_userId_position_idx" ON "page_favorites"("userId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "page_favorites_userId_pageId_key" ON "page_favorites"("userId", "pageId");

-- CreateIndex
CREATE INDEX "page_visits_userId_visitedAt_idx" ON "page_visits"("userId", "visitedAt");

-- CreateIndex
CREATE UNIQUE INDEX "page_visits_userId_pageId_key" ON "page_visits"("userId", "pageId");

-- CreateIndex
CREATE INDEX "page_mentions_userId_idx" ON "page_mentions"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "page_mentions_pageId_userId_key" ON "page_mentions"("pageId", "userId");

-- CreateIndex
CREATE INDEX "page_links_targetId_idx" ON "page_links"("targetId");

-- CreateIndex
CREATE UNIQUE INDEX "page_links_sourceId_targetId_key" ON "page_links"("sourceId", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "calendar_resources_organizationId_name_key" ON "calendar_resources"("organizationId", "name");

-- CreateIndex
CREATE INDEX "event_resources_resourceId_idx" ON "event_resources"("resourceId");

-- CreateIndex
CREATE UNIQUE INDEX "event_resources_eventId_resourceId_key" ON "event_resources"("eventId", "resourceId");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscriptions_userId_idx" ON "push_subscriptions"("userId");

-- CreateIndex
CREATE INDEX "calendar_events_seriesId_idx" ON "calendar_events"("seriesId");

-- CreateIndex
CREATE UNIQUE INDEX "page_updates_seq_key" ON "page_updates"("seq");

-- CreateIndex
CREATE INDEX "page_updates_pageId_seq_idx" ON "page_updates"("pageId", "seq");

-- AddForeignKey
ALTER TABLE "page_favorites" ADD CONSTRAINT "page_favorites_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_visits" ADD CONSTRAINT "page_visits_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_mentions" ADD CONSTRAINT "page_mentions_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_links" ADD CONSTRAINT "page_links_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_resources" ADD CONSTRAINT "event_resources_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "calendar_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_resources" ADD CONSTRAINT "event_resources_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "calendar_resources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

