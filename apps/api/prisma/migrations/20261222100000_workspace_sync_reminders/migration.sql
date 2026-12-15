-- 15단계: 팀스페이스·동기화 블록·날짜 리마인더·문서 변경 구독
-- CreateTable
CREATE TABLE "synced_blocks" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "sourcePageId" UUID NOT NULL,
    "content" JSONB NOT NULL,
    "contentText" TEXT NOT NULL DEFAULT '',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" UUID NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "synced_blocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_reminders" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "pageId" UUID NOT NULL,
    "nodeId" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "remindAt" TIMESTAMP(3) NOT NULL,
    "label" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "page_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "page_subscriptions" (
    "id" UUID NOT NULL,
    "pageId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "lastNotifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "page_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "synced_blocks_organizationId_idx" ON "synced_blocks"("organizationId");

-- CreateIndex
CREATE INDEX "synced_blocks_sourcePageId_idx" ON "synced_blocks"("sourcePageId");

-- CreateIndex
CREATE INDEX "page_reminders_remindAt_sentAt_idx" ON "page_reminders"("remindAt", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "page_reminders_pageId_nodeId_key" ON "page_reminders"("pageId", "nodeId");

-- CreateIndex
CREATE INDEX "page_subscriptions_userId_idx" ON "page_subscriptions"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "page_subscriptions_pageId_userId_key" ON "page_subscriptions"("pageId", "userId");

-- AddForeignKey
ALTER TABLE "synced_blocks" ADD CONSTRAINT "synced_blocks_sourcePageId_fkey" FOREIGN KEY ("sourcePageId") REFERENCES "pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_reminders" ADD CONSTRAINT "page_reminders_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "page_subscriptions" ADD CONSTRAINT "page_subscriptions_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;
