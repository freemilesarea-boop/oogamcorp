-- CreateEnum
CREATE TYPE "ReactionTarget" AS ENUM ('PAGE', 'COMMENT');

-- AlterTable
ALTER TABLE "comments" ADD COLUMN     "anchorId" UUID,
ADD COLUMN     "anchorText" TEXT;

-- AlterTable
ALTER TABLE "page_visits" ADD COLUMN     "viewCount" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "fullWidth" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lockedAt" TIMESTAMP(3),
ADD COLUMN     "lockedById" UUID,
ADD COLUMN     "smallText" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "page_share_links" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "pageId" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "includeSubpages" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3),
    "passwordHash" TEXT,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "lastViewedAt" TIMESTAMP(3),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedById" UUID,

    CONSTRAINT "page_share_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reactions" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "targetType" "ReactionTarget" NOT NULL,
    "targetId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "emoji" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "page_share_links_token_key" ON "page_share_links"("token");

-- CreateIndex
CREATE INDEX "page_share_links_organizationId_pageId_idx" ON "page_share_links"("organizationId", "pageId");

-- CreateIndex
CREATE INDEX "page_share_links_pageId_idx" ON "page_share_links"("pageId");

-- CreateIndex
CREATE INDEX "reactions_organizationId_targetType_targetId_idx" ON "reactions"("organizationId", "targetType", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "reactions_targetType_targetId_userId_emoji_key" ON "reactions"("targetType", "targetId", "userId", "emoji");

-- CreateIndex
CREATE INDEX "comments_anchorId_idx" ON "comments"("anchorId");

-- CreateIndex
CREATE INDEX "page_visits_pageId_visitedAt_idx" ON "page_visits"("pageId", "visitedAt");


-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'docs.share_public', 'docs', '문서 외부 공개(웹 공유 링크)', false, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON p."key" = 'docs.share_public' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER')
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
