-- 10단계: 공개 사이트 문의 처리 흐름 (보관 상태, 담당자, 동의 버전, 거래처 전환, IP 해시 기반 접수 제한 인덱스)
-- AlterEnum
ALTER TYPE "InquiryStatus" ADD VALUE 'ARCHIVED';

-- AlterTable
ALTER TABLE "contact_inquiries" ADD COLUMN     "assigneeId" UUID,
ADD COLUMN     "clientId" UUID,
ADD COLUMN     "consentVersion" TEXT,
ADD COLUMN     "convertedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "contact_inquiries_organizationId_assigneeId_idx" ON "contact_inquiries"("organizationId", "assigneeId");

-- CreateIndex
CREATE INDEX "contact_inquiries_organizationId_ipHash_createdAt_idx" ON "contact_inquiries"("organizationId", "ipHash", "createdAt");

