-- Behaviour tests for live crowding.
\set ON_ERROR_STOP off
set client_min_messages = notice;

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

insert into public.ride_reports (device_id, route_id, stop_id, trip_key, crowding, created_at, answered_at) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'R1', 'S1', 'T1', 4, now() - interval '10 minutes', null),
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'R1', 'S2', 'T1', 2, now() - interval '2 minutes', null),       -- same phone: only this one counts
  ('aaaaaaaa-0000-0000-0000-00000000000b', 'R1', 'S1', 'T1', 4, now() - interval '14 minutes', null),      -- old, so it weighs little
  ('aaaaaaaa-0000-0000-0000-00000000000c', 'R2', 'S1', 'T2', 3, now() - interval '20 minutes', null),      -- expired
  ('aaaaaaaa-0000-0000-0000-00000000000d', 'R3', 'S1', 'T3', 3, now(), now() - interval '30 minutes'),     -- answered long ago, sent late
  ('aaaaaaaa-0000-0000-0000-00000000000e', 'R4', 'S1', 'T4', 3, now(), now() + interval '1 day');          -- a phone clock set ahead

set role anon;
do $t$
declare r jsonb := t.jq($q$select public.trip_crowding(array['T1','T2','T3','T4','none'])$q$);
begin
  perform t.report('crowding: one vote per phone, newer weighs more', r->'T1'->>'level' = '2' and r->'T1'->>'riders' = '2' and r->'T1'->>'stop' = 'S2', r::text);
  perform t.report('crowding: old and late answers disappear', not r ? 'T2' and not r ? 'T3');
  perform t.report('crowding: a future time counts as now', (r->'T4'->>'age')::int between 0 and 5);
  perform t.report('crowding: gives nothing about the phone', (select array_agg(k order by k) from jsonb_object_keys(r->'T1') k) = array['age','level','riders','stop']);
  perform t.report('crowding: anon can send an answer with a trip', t.err($q$insert into public.ride_reports (device_id, route_id, trip_key, answered_at, crowding) values (gen_random_uuid(), 'R1', 'T9', now(), 1)$q$) is null);
  perform t.report('crowding: anon still cannot read answers', t.err('select * from public.ride_reports') is not null);
end $t$;
reset role;
