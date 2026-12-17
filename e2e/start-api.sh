#!/usr/bin/env bash
# E2E 전용 API 기동: oogam_e2e DB 에 마이그레이션 적용 → 테이블 비우기 → 시드 → 실행
# 안전장치: DB 이름이 _e2e 로 끝나지 않으면 중단한다.
set -euo pipefail
cd "$(dirname "$0")/../apps/api"
export NODE_ENV=development
export DATABASE_URL="${E2E_DATABASE_URL}"
DB_NAME="$(echo "${DATABASE_URL%%\?*}" | sed 's#.*/##')"
case "$DB_NAME" in *_e2e) ;; *) echo "E2E DB 이름이 _e2e 로 끝나야 합니다: $DB_NAME" >&2; exit 1 ;; esac
export SEED_OWNER_EMAIL=owner@e2e.oogam
export SEED_OWNER_PASSWORD='E2eOwnerPassw0rd'
export SWAGGER_ENABLED=false
export LOG_LEVEL=warn
# E2E 는 짧은 시간에 여러 번 로그인하므로 IP 로그인 제한만 완화 (운영 기본 10/분)
export LOGIN_RATE_LIMIT_PER_MIN=200
export STORAGE_LOCAL_DIR=./.e2e-storage
npx prisma migrate deploy >/dev/null
node -e '
const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();
(async () => {
  const t = await p.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname=${"public"} AND tablename <> ${"_prisma_migrations"}`;
  await p.$executeRawUnsafe("TRUNCATE " + t.map((x) => `"${x.tablename}"`).join(", ") + " RESTART IDENTITY CASCADE");
  await p.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });'
npx tsx prisma/seed.ts >/dev/null
# 총 매출: 같은 E2E DB 안에 서비스 매출 뷰(oogam_feed.revenue)를 흉내 낸 가짜 피드를 만든다 (srr.kr 자리)
node -e '
const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();
(async () => {
  await p.$executeRawUnsafe("CREATE SCHEMA IF NOT EXISTS oogam_feed");
  await p.$executeRawUnsafe(`CREATE OR REPLACE VIEW oogam_feed.revenue AS
    SELECT * FROM (VALUES
      (\x27enroll:e2e-1\x27, \x27강의\x27, \x27AI 음원 수익화 강의 8기\x27, 550000::numeric, 0::numeric, \x27PAID\x27, now() - interval \x272 hours\x27, NULL::timestamptz, \x27mul-1\x27, now()),
      (\x27enroll:e2e-2\x27, \x27강의\x27, \x27AI 음원 수익화 강의 8기\x27, 550000::numeric, 550000::numeric, \x27CANCELED\x27, now() - interval \x271 hour\x27, now(), \x27mul-2\x27, now()),
      (\x27membership:e2e-1\x27, \x27멤버십\x27, \x27커뮤니티\x27, 29000::numeric, 0::numeric, \x27PAID\x27, now() - interval \x273 hours\x27, NULL::timestamptz, \x27mul-3\x27, now())
    ) AS t(external_id, category, product, amount, refund_amount, status, paid_at, canceled_at, payapp_mul_no, updated_at)`);
  await p.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });'
export REVENUE_FEED_SRR_URL="${E2E_DATABASE_URL}"
exec node dist/main.js
