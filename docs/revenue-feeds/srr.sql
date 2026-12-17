-- srr.kr (Supabase 프로젝트 tyrhbiwvwmdybwaydvto) → 회사 총 매출 피드
-- 결제가 실제로 된 건만 한 줄씩 내보낸다. 개인정보(이름·이메일·전화)는 내보내지 않는다.
create schema if not exists oogam_feed;

create or replace view oogam_feed.revenue as
-- 강의 신청 (결제 완료 / 결제 후 취소)
select 'enroll:' || e.id::text as external_id, '강의'::text as category, c.title::text as product,
       e.amount_paid::numeric as amount,
       case when e.status = 'cancelled' then e.amount_paid else 0 end::numeric as refund_amount,
       case when e.status = 'cancelled' then 'CANCELED' else 'PAID' end as status,
       e.paid_at::timestamptz as paid_at, e.cancelled_at::timestamptz as canceled_at,
       e.payapp_mul_no::text as payapp_mul_no, e.updated_at::timestamptz as updated_at
from public.course_enrollments e
left join public.courses c on c.id = e.course_id
where e.paid_at is not null and e.status in ('paid', 'cancelled') and coalesce(e.amount_paid, 0) > 0
union all
-- 전자책
select 'ebook:' || p.id::text, '전자책', b.title::text, p.price_paid::numeric, 0::numeric, 'PAID',
       p.purchased_at::timestamptz, null::timestamptz, p.payapp_mul_no::text, p.purchased_at::timestamptz
from public.ebook_purchases p
left join public.ebooks b on b.id = p.ebook_id
where p.payment_status = 'completed' and p.purchased_at is not null and coalesce(p.price_paid, 0) > 0
union all
-- 프로그램
select 'program:' || p.id::text, '프로그램', g.title::text, p.price_paid::numeric, 0::numeric, 'PAID',
       p.purchased_at::timestamptz, null::timestamptz, null::text, p.purchased_at::timestamptz
from public.program_purchases p
left join public.programs g on g.id = p.program_id
where p.payment_status = 'completed' and p.purchased_at is not null and coalesce(p.price_paid, 0) > 0
union all
-- 멤버십 정기결제 (페이앱)
select 'membership:' || t.id::text, '멤버십', coalesce(mp.name, ms.plan_id, '멤버십')::text, t.amount::numeric,
       case when t.status = 'cancelled' then t.amount else 0 end::numeric,
       case when t.status = 'cancelled' then 'CANCELED' else 'PAID' end,
       t.paid_at::timestamptz, case when t.status = 'cancelled' then t.created_at::timestamptz end,
       t.provider_transaction_id::text, coalesce(t.paid_at, t.created_at)::timestamptz
from public.payment_transactions t
left join public.membership_subscriptions ms on ms.id = t.subscription_id
left join public.membership_plans mp on mp.id = ms.plan_id
where t.paid_at is not null and t.status in ('paid', 'cancelled') and coalesce(t.amount, 0) > 0
union all
-- 이전 구독 결제
select 'suborder:' || o.id::text, '구독', coalesce(o.plan_type, '구독')::text, o.price::numeric, 0::numeric, 'PAID',
       coalesce(o.updated_at, o.created_at)::timestamptz, null::timestamptz, o.payapp_mul_no::text, o.updated_at::timestamptz
from public.subscription_orders o
where o.status = 'paid' and coalesce(o.price, 0) > 0;
