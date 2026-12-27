-- Behaviour tests for the owner's usage view.
-- Run by scripts/test-sql.sh on a fresh scratch database after every migration is applied.
\set ON_ERROR_STOP off
set client_min_messages = notice;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'owner@example.com'),
  ('00000000-0000-0000-0000-000000000002', 'rider2@example.com'),
  ('00000000-0000-0000-0000-000000000003', 'rider3@example.com');
insert into public.admins values ('owner@example.com');

create schema t;
create function t.report(name text, ok boolean, info text default '') returns void language plpgsql as $t$
begin raise notice '%: % %', case when ok then 'PASS' else 'FAIL' end, name, coalesce(info, ''); end $t$;
create function t.err(stmt text) returns text language plpgsql as $t$
begin execute stmt; return null; exception when others then return sqlerrm; end $t$;
-- Runs a query that returns one jsonb value; on an error returns {"error": message}.
create function t.jq(stmt text) returns jsonb language plpgsql as $t$
declare r jsonb;
begin execute stmt into r; return r; exception when others then return jsonb_build_object('error', sqlerrm); end $t$;
grant usage on schema t to anon, authenticated;
grant execute on all functions in schema t to anon, authenticated;

-- One visit that went all the way, one that searched and found nothing, one that only opened.
insert into public.events (session_id, name, created_at)
select s::uuid, n, now() from (values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'app_open'), ('aaaaaaaa-0000-0000-0000-000000000001', 'day_first'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'week_first'), ('aaaaaaaa-0000-0000-0000-000000000001', 'month_first'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'first_ever'), ('aaaaaaaa-0000-0000-0000-000000000001', 'trip_planned'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'ride_go'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'app_open'), ('aaaaaaaa-0000-0000-0000-000000000002', 'day_first'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'no_trip'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'app_open'), ('aaaaaaaa-0000-0000-0000-000000000003', 'ride_go')) v(s, n);

select set_config('request.jwt.claims', '{"email":"owner@example.com"}', false);
set role authenticated;
do $t$
declare r jsonb := t.jq('select public.admin_usage(7)');
begin
  perform t.report('usage: today, week and month count phones', (r->>'today')::int = 2 and (r->>'week')::int = 1 and (r->>'month')::int = 1, r::text);
  perform t.report('usage: new users', (r->>'new_users')::int = 1);
  perform t.report('usage: the path from opening to riding', r->'funnel' = '{"opened":3,"searched":2,"planned":1,"rode":1}'::jsonb, (r->'funnel')::text);
  perform t.report('usage: hours and weekdays count opens', (r->'by_hour'->0->>'n')::int = 3 and (r->'by_weekday'->0->>'n')::int = 3);
end $t$;
reset role;
select set_config('request.jwt.claims', '{"email":"rider2@example.com"}', false);
set role authenticated;
do $t$ begin perform t.report('usage: a rider is refused', t.err('select public.admin_usage(7)') = 'not allowed'); end $t$;
reset role;
set role anon;
do $t$ begin
  perform t.report('usage: anon cannot call it', t.err('select public.admin_usage(7)') is not null);
  perform t.report('usage: anon can add the new counts', t.err($q$insert into public.events (session_id, name) values (gen_random_uuid(), 'day_first')$q$) is null);
  perform t.report('usage: unknown names are still refused', t.err($q$insert into public.events (session_id, name) values (gen_random_uuid(), 'other')$q$) is not null);
end $t$;
reset role;
