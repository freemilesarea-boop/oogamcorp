-- OOGAM CMS 직원 계정 1회용 설정 링크 발급 (Supabase SQL Editor 에서 대표자가 직접 실행)
-- - 아래 emails 목록의 각 계정에 대해 설정 링크를 1개씩 만든다. 직원이 링크를 열어 이름·비밀번호를 직접 정하면 계정이 생성된다.
-- - 등급: MANAGER(매니저) — 홈페이지 CMS 보기·수정 가능, 게시는 불가(게시는 최고관리자·경영진만).
-- - 토큰은 이 쿼리 안에서 무작위 생성되며 DB 에는 SHA-256 해시만 저장된다. 링크는 24시간 동안 1회만 사용 가능.
-- - 다시 실행하면 같은 이메일의 미사용 링크는 무효화되고 새 링크가 나온다. 이미 활성화된 계정의 링크는 사용 시 거부된다.
-- - 링크는 각 직원에게만 개별 전달하고, 실행 후 쿼리 탭은 저장하지 말고 닫는다.
begin;

with emails(email) as (
  values ('minseo@oogam.co.kr'), ('dohj@oogam.co.kr')
), old_links as (
  update oogam.invitations i set "revokedAt" = now(), "updatedAt" = now()
    from emails e
   where i.email = e.email and i."acceptedAt" is null and i."revokedAt" is null
  returning i.id
), t as (
  select e.email,
         replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') as tok
    from emails e
), ins as (
  insert into oogam.invitations (id, "organizationId", email, "roleId", "tokenHash", "invitedById", "expiresAt", "createdAt", "updatedAt")
  select gen_random_uuid(), o.id, t.email, r.id, encode(sha256(convert_to(t.tok, 'UTF8')), 'hex'), owner_u.id,
         now() + interval '24 hours', now(), now()
    from t
    join oogam.organizations o on o.slug = 'oogam'
    join oogam.roles r on r."organizationId" = o.id and r.key = 'MANAGER'
    join oogam.users owner_u on owner_u.email = 'ceo@oogam.co.kr'
  returning email
)
select t.email,
       'https://oogam.co.kr/admin/accept-invite?token=' || t.tok as setup_link,
       exists (select 1 from ins where ins.email = t.email) as created,
       (select count(*) from old_links) as revoked_old_links
  from t
 order by t.email;

commit;
