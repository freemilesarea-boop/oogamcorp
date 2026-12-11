-- CreateTable
CREATE TABLE "google_calendar_links" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "googleEmail" TEXT NOT NULL,
    "refreshTokenSealed" TEXT NOT NULL,
    "accessTokenSealed" TEXT,
    "accessExpiresAt" TIMESTAMP(3),
    "calendarId" TEXT NOT NULL DEFAULT 'primary',
    "syncToken" TEXT,
    "pushedThrough" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "google_calendar_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "google_event_links" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "googleEventId" TEXT NOT NULL,
    "origin" TEXT NOT NULL DEFAULT 'OOGAM',
    "oogamUpdatedAt" TIMESTAMP(3) NOT NULL,
    "googleUpdated" TEXT,
    "ignored" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "google_event_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "google_calendar_links_userId_key" ON "google_calendar_links"("userId");

-- CreateIndex
CREATE INDEX "google_event_links_eventId_idx" ON "google_event_links"("eventId");

-- CreateIndex
CREATE UNIQUE INDEX "google_event_links_userId_eventId_key" ON "google_event_links"("userId", "eventId");

-- CreateIndex
CREATE UNIQUE INDEX "google_event_links_userId_googleEventId_key" ON "google_event_links"("userId", "googleEventId");

-- AddForeignKey
ALTER TABLE "google_calendar_links" ADD CONSTRAINT "google_calendar_links_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "google_event_links" ADD CONSTRAINT "google_event_links_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "google_event_links" ADD CONSTRAINT "google_event_links_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "calendar_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

