-- 듣다 (Supabase 프로젝트 nsoesrvwkxqifjcxzvol) → 회사 총 매출 피드
create schema if not exists oogam_feed;

create or replace view oogam_feed.revenue as
-- 회원 구독 결제 (개인·아티스트·사업자)
select 'order:' || o.id::text as external_id,
       case o.plan_type
         when 'individual' then '개인 구독'
         when 'business' then '사업자 구독'
         when 'artist_student' then '아티스트 구독'
         when 'artist_general' then '아티스트 구독'
         else '구독' end::text as category,
       coalesce(o.plan_type, '구독')::text as product,
       coalesce(o.final_amount, o.amount)::numeric as amount,
       case when o.status in ('refunded', 'canceled', 'cancelled') then coalesce(o.final_amount, o.amount) else 0 end::numeric as refund_amount,
       case when o.status = 'refunded' then 'REFUNDED' when o.status in ('canceled', 'cancelled') then 'CANCELED' else 'PAID' end as status,
       o.paid_at::timestamptz as paid_at, coalesce(o.refunded_at, o.canceled_at)::timestamptz as canceled_at,
       o.payapp_mul_no::text as payapp_mul_no, o.updated_at::timestamptz as updated_at
from public.payment_orders o
where o.paid_at is not null and o.status in ('paid', 'refunded', 'canceled', 'cancelled') and coalesce(o.final_amount, o.amount, 0) > 0
union all
-- 매장·기업 결제
select 'enterprise:' || o.id::text, '매장·기업 구독', coalesce(o.payer_type, '기업')::text, o.amount::numeric,
       case when o.status in ('canceled', 'cancelled', 'refunded') then o.amount else 0 end::numeric,
       case when o.status = 'refunded' then 'REFUNDED' when o.status in ('canceled', 'cancelled') then 'CANCELED' else 'PAID' end,
       o.paid_at::timestamptz, case when o.status <> 'paid' then o.updated_at::timestamptz end,
       o.payapp_mul_no::text, o.updated_at::timestamptz
from public.enterprise_payment_orders o
where o.paid_at is not null and o.status in ('paid', 'refunded', 'canceled', 'cancelled') and coalesce(o.amount, 0) > 0;
