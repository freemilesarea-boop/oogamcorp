-- 11단계: 회의실·장비 예약 (자원·예약·반복 규칙·참석자) + 이중 예약 방지 배제 제약
-- 필수 확장: pg_trgm(검색 인덱스), btree_gist(배제 제약에서 uuid 를 = 로 비교). 이 마이그레이션은 확장을 만들지 않는다
-- (운영 Supabase 는 extensions 스키마에 설치 — btree_gist 를 미리 설치해야 한다).
-- 연산자 클래스(gin_trgm_ops, gist uuid_ops)를 스키마 없이 쓰므로 확장이 public 또는 extensions 스키마에 있어도
-- 찾을 수 있게 이 세션의 search_path 뒤에 두 스키마를 덧붙인다 (테이블 생성 위치인 첫 번째 스키마는 바뀌지 않는다).
SELECT set_config('search_path', current_setting('search_path') || ', public, extensions', false);

-- CreateEnum
CREATE TYPE "ReservationResourceType" AS ENUM ('ROOM', 'EQUIPMENT', 'VEHICLE', 'OTHER');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED', 'CANCELED');

-- CreateEnum
CREATE TYPE "BookingFrequency" AS ENUM ('DAILY', 'WEEKLY');

-- CreateTable
CREATE TABLE "reservation_resources" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "type" "ReservationResourceType" NOT NULL DEFAULT 'ROOM',
    "name" TEXT NOT NULL,
    "location" TEXT,
    "capacity" INTEGER,
    "description" TEXT,
    "photoFileId" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "minDurationMin" INTEGER NOT NULL DEFAULT 30,
    "maxDurationMin" INTEGER NOT NULL DEFAULT 240,
    "openMinute" INTEGER NOT NULL DEFAULT 480,
    "closeMinute" INTEGER NOT NULL DEFAULT 1320,
    "maxAdvanceDays" INTEGER NOT NULL DEFAULT 60,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "approverIds" UUID[],
    "allowedRoleKeys" TEXT[],
    "allowedDepartmentIds" UUID[],
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reservation_resources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_series" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "resourceId" UUID NOT NULL,
    "organizerId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "attendeeIds" UUID[],
    "frequency" "BookingFrequency" NOT NULL,
    "interval" INTEGER NOT NULL DEFAULT 1,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "endAt" TIMESTAMPTZ(3) NOT NULL,
    "untilDate" DATE,
    "count" INTEGER,
    "materializedTo" TIMESTAMPTZ(3),
    "generated" INTEGER NOT NULL DEFAULT 0,
    "canceledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "booking_series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bookings" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "resourceId" UUID NOT NULL,
    "seriesId" UUID,
    "title" TEXT NOT NULL,
    "organizerId" UUID NOT NULL,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "endAt" TIMESTAMPTZ(3) NOT NULL,
    "status" "BookingStatus" NOT NULL DEFAULT 'CONFIRMED',
    "note" TEXT,
    "detached" BOOLEAN NOT NULL DEFAULT false,
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "canceledById" UUID,
    "canceledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "reminderSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "booking_attendees" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_attendees_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reservation_resources_organizationId_active_idx" ON "reservation_resources"("organizationId", "active");

-- CreateIndex
CREATE INDEX "reservation_resources_name_trgm_idx" ON "reservation_resources" USING GIN ("name" gin_trgm_ops);

-- CreateIndex
CREATE INDEX "reservation_resources_location_trgm_idx" ON "reservation_resources" USING GIN ("location" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "reservation_resources_organizationId_name_key" ON "reservation_resources"("organizationId", "name");

-- CreateIndex
CREATE INDEX "booking_series_organizationId_idx" ON "booking_series"("organizationId");

-- CreateIndex
CREATE INDEX "bookings_organizationId_startAt_idx" ON "bookings"("organizationId", "startAt");

-- CreateIndex
CREATE INDEX "bookings_resourceId_startAt_idx" ON "bookings"("resourceId", "startAt");

-- CreateIndex
CREATE INDEX "bookings_organizerId_startAt_idx" ON "bookings"("organizerId", "startAt");

-- CreateIndex
CREATE INDEX "bookings_seriesId_idx" ON "bookings"("seriesId");

-- CreateIndex
CREATE INDEX "bookings_status_startAt_idx" ON "bookings"("status", "startAt");

-- CreateIndex
CREATE INDEX "booking_attendees_userId_idx" ON "booking_attendees"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "booking_attendees_bookingId_userId_key" ON "booking_attendees"("bookingId", "userId");

-- AddForeignKey
ALTER TABLE "booking_series" ADD CONSTRAINT "booking_series_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "reservation_resources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "reservation_resources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "booking_series"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_organizerId_fkey" FOREIGN KEY ("organizerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_attendees" ADD CONSTRAINT "booking_attendees_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "booking_attendees" ADD CONSTRAINT "booking_attendees_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- 이중 예약 방지: 같은 자원의 활성(PENDING·CONFIRMED) 예약은 [시작, 종료) 구간이 겹칠 수 없다
-- (끝 시각 = 다음 시작 시각은 허용). Prisma 스키마로 표현할 수 없어 raw SQL 로 유지한다.
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_end_after_start" CHECK ("endAt" > "startAt");
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_no_overlap"
  EXCLUDE USING gist ("resourceId" WITH =, tstzrange("startAt", "endAt", '[)') WITH &&)
  WHERE ("status" IN ('PENDING', 'CONFIRMED'))
  -- 반복 예약 전체 시각 변경처럼 한 트랜잭션에서 여러 회차를 옮길 때만 SET CONSTRAINTS ... DEFERRED 로 커밋 시점에 검사한다
  DEFERRABLE INITIALLY IMMEDIATE;

-- 권한 카탈로그 + 기본 역할 부여 (이미 있으면 건너뜀)
INSERT INTO "permissions" ("id", "key", "module", "label", "sensitive", "updatedAt") VALUES
  (gen_random_uuid(), 'reservations.read', 'reservations', '회의실·장비 예약(조회·예약)', false, now()),
  (gen_random_uuid(), 'reservations.manage', 'reservations', '예약 자원 관리·예약 취소(관리자)', false, now())
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), r."id", p."id"
FROM "roles" r
JOIN "permissions" p ON (p."key" = 'reservations.read' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE', 'GUEST'))
                     OR (p."key" = 'reservations.manage' AND r."key" IN ('OWNER', 'EXECUTIVE', 'MANAGER'))
WHERE r."isSystem" = true
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
