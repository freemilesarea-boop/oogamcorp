-- 새 Postgres 볼륨을 만들 때 한 번 실행된다 (docker-entrypoint-initdb.d).
-- 10단계 검색 인덱스(gin_trgm_ops)에 필요한 pg_trgm 과 11단계 예약 중복 방지(배제 제약)에 필요한 btree_gist 를 운영(Supabase)과 같은 extensions 스키마에 설치한다.
-- 이미 있는 볼륨은 이 파일이 실행되지 않으므로 아래 문장을 직접 한 번 실행한다.
create schema if not exists extensions;
create extension if not exists pg_trgm schema extensions;
create extension if not exists btree_gist schema extensions;
do $$ begin
  execute format('alter database %I set search_path = public, extensions', current_database());
end $$;
