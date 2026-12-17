-- E2UM (Supabase 프로젝트 iaeddpjzwkrifdhmuuwx) → 회사 총 매출 피드
-- 광고주가 입금한 캠페인 정산 = 회사로 들어온 매출 (부가세 포함 입금액).
-- 크리에이터 지급(creator_payout_total)은 비용이라 여기서 빼지 않는다. 회사 몫만 보려면 mcn_revenue 를 쓰면 된다.
create schema if not exists oogam_feed;
revoke all on schema oogam_feed from public, anon, authenticated;

create or replace view oogam_feed.revenue as
select 'settlement:' || s.id::text as external_id,
       '광고 캠페인'::text as category,
       coalesce(c.name, c.brand_name, '캠페인')::text as product,
       coalesce(s.supply_amount + s.vat_amount, s.gross_amount)::numeric as amount,
       0::numeric as refund_amount,
       'PAID'::text as status,
       (s.advertiser_paid_date::timestamp at time zone 'Asia/Seoul') as paid_at,
       null::timestamptz as canceled_at,
       null::text as payapp_mul_no,
       s.updated_at::timestamptz as updated_at
from public.campaign_settlements s
left join public.campaigns c on c.id = s.campaign_id
where s.advertiser_payment_status = 'paid' and s.advertiser_paid_date is not null
  and coalesce(s.supply_amount + s.vat_amount, s.gross_amount, 0) > 0;
revoke all on oogam_feed.revenue from public, anon, authenticated;

-- 읽기 전용 계정 (비밀번호는 SCRAM 해시로만 넣는다 — 원문은 Vercel REVENUE_FEED_E2UM_URL 에만 있다)
-- create role oogam_revenue_reader login noinherit connection limit 3;
-- alter role oogam_revenue_reader set statement_timeout = '30s';
-- alter role oogam_revenue_reader set default_transaction_read_only = on;
grant usage on schema oogam_feed to oogam_revenue_reader;
grant select on oogam_feed.revenue to oogam_revenue_reader;
