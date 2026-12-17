-- 스튜디오보다 (Supabase 프로젝트 wxdlcjgvclyygjvimhgn) → 회사 총 매출 피드
create schema if not exists oogam_feed;

create or replace view oogam_feed.revenue as
-- 제작 결제 (계약금·잔금·추가)
select 'payment:' || p.id::text as external_id,
       case p.type when 'deposit' then '제작 계약금' when 'balance' then '제작 잔금' when 'extra' then '추가 작업' else '제작' end::text as category,
       coalesce(p.title, p.type)::text as product,
       p.amount::numeric as amount,
       case when p.status in ('refunded', 'cancelled', 'canceled') then p.amount else 0 end::numeric as refund_amount,
       case when p.status = 'refunded' then 'REFUNDED' when p.status in ('cancelled', 'canceled') then 'CANCELED' else 'PAID' end as status,
       p.paid_at::timestamptz as paid_at, coalesce(p.refunded_at, p.cancelled_at)::timestamptz as canceled_at,
       p.payapp_mul_no::text as payapp_mul_no, p.updated_at::timestamptz as updated_at
from public.payments p
where p.paid_at is not null and p.status in ('paid', 'completed', 'refunded', 'cancelled', 'canceled') and coalesce(p.amount, 0) > 0
union all
-- 월 구독 청구
select 'invoice:' || i.id::text, '월 구독', coalesce(s.plan_name, '월 구독')::text, i.amount::numeric, 0::numeric, 'PAID',
       i.charged_at::timestamptz, null::timestamptz, i.payapp_mul_no::text, i.updated_at::timestamptz
from public.subscription_invoices i
left join public.subscriptions s on s.id = i.subscription_id
where i.charged_at is not null and i.status in ('paid', 'charged', 'succeeded', 'completed') and coalesce(i.amount, 0) > 0;
