-- Behaviour tests for the owner's "buses by day" view and riders' saved places.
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

-- Rider answers around the IST day 2026-12-21. The day runs 2026-12-20 18:30 UTC to 2026-12-21 18:30 UTC.
insert into public.ride_reports (device_id, route_id, stop_id, crowding, timing, created_at) values
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'R1', 'S1', 4, 2, '2026-12-21 05:00+00'),   -- 10:30 IST
  ('aaaaaaaa-0000-0000-0000-00000000000b', 'R1', 'S1', 2, 1, '2026-12-21 05:30+00'),   -- 11:00 IST
  ('aaaaaaaa-0000-0000-0000-00000000000a', 'R1', 'S2', 1, 1, '2026-12-21 14:00+00'),   -- 19:30 IST
  ('aaaaaaaa-0000-0000-0000-00000000000c', 'R2', 'S1', 3, 1, '2026-12-21 05:10+00'),   -- 10:40 IST
  ('aaaaaaaa-0000-0000-0000-00000000000d', 'R1', 'S1', 3, 1, '2026-12-20 18:40+00'),   -- 00:10 IST on the 21st: counts
  ('aaaaaaaa-0000-0000-0000-00000000000e', 'R9', 'S1', 3, 1, '2026-12-21 18:40+00');   -- 00:10 IST on the 22nd: does not
insert into public.events (session_id, name, q, created_at) values
  (gen_random_uuid(), 'line_open', 'R1', '2026-12-21 06:00+00'),
  (gen_random_uuid(), 'line_open', 'R1', '2026-12-21 06:05+00'),
  (gen_random_uuid(), 'line_open', 'R1', '2026-12-21 06:10+00'),
  (gen_random_uuid(), 'ride_go',   'R1', '2026-12-21 06:20+00'),
  (gen_random_uuid(), 'line_open', 'R2', '2026-12-21 07:00+00'),
  (gen_random_uuid(), 'line_open', 'R1', '2026-12-21 18:40+00'),                       -- next IST day
  (gen_random_uuid(), 'line_open', null, '2026-12-21 06:30+00');                        -- old-style event without a line

-- ---------------------------------------------------------------- buses by day
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","email":"owner@example.com"}', true);
do $t$
declare j jsonb; r1 jsonb; r2 jsonb;
begin
  j := t.jq($s$select public.admin_bus_day('2026-12-21')$s$);
  perform t.report('bus day: the owner can read a day', not (j ? 'error'), coalesce(j->>'error', ''));
  r1 := (select x from jsonb_array_elements(j->'by_line') x where x->>'route_id' = 'R1');
  r2 := (select x from jsonb_array_elements(j->'by_line') x where x->>'route_id' = 'R2');
  perform t.report('bus day: answers and phones are counted per line for that IST day', (r1->>'reports')::int = 4 and (r1->>'phones')::int = 3 and (r2->>'reports')::int = 1, r1::text || ' ' || r2::text);
  perform t.report('bus day: an answer just after IST midnight belongs to the next day', not exists (select 1 from jsonb_array_elements(j->'by_line') x where x->>'route_id' = 'R9'));
  perform t.report('bus day: lines opened and journeys started are counted per line', (r1->>'opens')::int = 3 and (r1->>'rides')::int = 1 and (r2->>'opens')::int = 1 and (r2->>'rides')::int = 0, r1::text);
  perform t.report('bus day: the crowded share is the share of standing or packed answers', (r1->>'crowded_share')::numeric = 0.5, r1::text);
  perform t.report('bus day: answers are grouped by hour in IST', (select coalesce(sum((x->>'reports')::int), 0) from jsonb_array_elements(j->'by_hour') x) = 5
    and (select (x->>'reports')::int from jsonb_array_elements(j->'by_hour') x where (x->>'hour')::int = 10) = 2, (j->'by_hour')::text);
  perform t.report('bus day: the response says which day and no stop', j->>'day' = '2026-12-21' and (j->>'stop') is null, j->>'day');
end $t$;
do $t$
declare j jsonb; r1 jsonb;
begin
  j := t.jq($s$select public.admin_bus_day('2026-12-21', 'S1')$s$);
  r1 := (select x from jsonb_array_elements(j->'by_line') x where x->>'route_id' = 'R1');
  perform t.report('bus day: choosing a stop keeps only the answers given there', (r1->>'reports')::int = 3 and (select count(*) from jsonb_array_elements(j->'by_line')) = 2, (j->'by_line')::text);
  perform t.report('bus day: with a stop chosen, opens and journeys are not guessed', r1->'opens' = 'null'::jsonb and r1->'rides' = 'null'::jsonb, r1::text);
  perform t.report('bus day: the stop is echoed back', j->>'stop' = 'S1');
  j := t.jq($s$select public.admin_bus_day('2026-12-21', 'NOPE')$s$);
  perform t.report('bus day: a stop nobody reported at gives an empty list, not an error', not (j ? 'error') and jsonb_array_length(j->'by_line') = 0, j::text);
  j := t.jq($s$select public.admin_bus_day('2030-01-01')$s$);
  perform t.report('bus day: a quiet day gives empty lists, not an error', not (j ? 'error') and jsonb_array_length(j->'by_line') = 0 and jsonb_array_length(j->'by_hour') = 0, j::text);
  j := t.jq($s$select public.admin_bus_day(null)$s$);
  perform t.report('bus day: no date means today in IST', not (j ? 'error') and j->>'day' = (now() at time zone 'Asia/Kolkata')::date::text, j->>'day');
  j := t.jq($s$select public.admin_bus_day('2026-12-21', repeat('x', 200))$s$);
  perform t.report('bus day: an over-long stop is refused', j ? 'error', j::text);
end $t$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002","email":"rider2@example.com"}', true);
do $t$
declare j jsonb;
begin
  j := t.jq($s$select public.admin_bus_day('2026-12-21')$s$);
  perform t.report('bus day: a rider is refused', (j->>'error') ilike '%not allowed%', j::text);
end $t$;
rollback;

begin;
set local role anon;
do $t$
declare j jsonb;
begin
  j := t.jq($s$select public.admin_bus_day('2026-12-21')$s$);
  perform t.report('bus day: an anonymous phone cannot call it', (j->>'error') ilike '%permission denied%', j::text);
end $t$;
rollback;

-- ---------------------------------------------------------------- saved places
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002"}', true);
do $t$
declare e text;
begin
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values (auth.uid(), 'home', 'Bopal, Ahmedabad', 23.0225, 72.4660)$s$);
  perform t.report('places: a rider can save a home', e is null, coalesce(e, ''));
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values (auth.uid(), 'work', 'SG Highway', 23.0300, 72.5100), (auth.uid(), 'gym', 'Cult Fit Satellite', 23.0270, 72.5190)$s$);
  perform t.report('places: and a work and a gym', e is null and (select count(*) from public.saved_places) = 3, coalesce(e, ''));
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values (auth.uid(), 'home', 'Second home', 23.0, 72.5)$s$);
  perform t.report('places: only one of each kind per rider', e ilike '%duplicate key%', coalesce(e, 'accepted'));
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values (auth.uid(), 'home', 'Navrangpura', 23.0395, 72.5600) on conflict (user_id, kind) do update set name = excluded.name, lat = excluded.lat, lon = excluded.lon$s$);
  perform t.report('places: saving home again replaces it', e is null and (select name from public.saved_places where kind = 'home') = 'Navrangpura' and (select count(*) from public.saved_places) = 3, coalesce(e, ''));
  e := t.err($s$delete from public.saved_places where kind = 'gym'$s$);
  perform t.report('places: a rider can clear one', e is null and (select count(*) from public.saved_places) = 2, coalesce(e, ''));
end $t$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002"}', true);
do $t$
declare e text;
begin
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values (auth.uid(), 'school', 'X', 23.0, 72.5)$s$);
  perform t.report('places: only home, work and gym are allowed', e ilike '%kind%', coalesce(e, 'accepted'));
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values (auth.uid(), 'home', '', 23.0, 72.5)$s$);
  perform t.report('places: a name is required', e ilike '%name%', coalesce(e, 'accepted'));
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values (auth.uid(), 'home', repeat('x', 61), 23.0, 72.5)$s$);
  perform t.report('places: a name over 60 characters is refused', e ilike '%name%', coalesce(e, 'accepted'));
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values (auth.uid(), 'home', 'Mumbai', 19.0760, 72.8777)$s$);
  perform t.report('places: a place outside the Ahmedabad area is refused', e ilike '%lat%' or e ilike '%lon%' or e ilike '%area%', coalesce(e, 'accepted'));
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values (auth.uid(), 'home', 'Nowhere', 'NaN', 72.5)$s$);
  perform t.report('places: a non-number is refused', e is not null, coalesce(e, 'accepted'));
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values (auth.uid(), 'home', 'GIFT City', 23.1600, 72.6800)$s$);
  perform t.report('places: Gandhinagar and GIFT City are inside the area', e is null, coalesce(e, ''));
end $t$;
rollback;

-- Other riders and the owner cannot see or touch someone's places.
begin;
insert into public.saved_places (user_id, kind, name, lat, lon) values ('00000000-0000-0000-0000-000000000002', 'home', 'Private home', 23.0225, 72.4660);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000003"}', true);
do $t$
declare e text; n int;
begin
  perform t.report('places: another rider sees none of them', (select count(*) from public.saved_places) = 0);
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values ('00000000-0000-0000-0000-000000000002', 'work', 'Planted', 23.0, 72.5)$s$);
  perform t.report('places: and cannot write one for someone else', e ilike '%row-level security%', coalesce(e, 'accepted'));
  update public.saved_places set name = 'Hijacked' where user_id = '00000000-0000-0000-0000-000000000002';
  get diagnostics n = row_count;
  perform t.report('places: or change one', n = 0, n::text);
  delete from public.saved_places where user_id = '00000000-0000-0000-0000-000000000002';
  get diagnostics n = row_count;
  perform t.report('places: or delete one', n = 0, n::text);
end $t$;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","email":"owner@example.com"}', true);
do $t$
declare j jsonb;
begin
  perform t.report('places: even the owner cannot read riders'' saved places', (select count(*) from public.saved_places) = 0);
  j := t.jq($s$select public.admin_overview(30)$s$);
  perform t.report('places: and the owner overview does not carry them', position('Private home' in j::text) = 0 and position('saved' in j::text) = 0, left(j::text, 80));
  j := t.jq($s$select public.admin_bus_day('2026-12-21')$s$);
  perform t.report('places: nor does the bus-day view', position('Private home' in j::text) = 0);
end $t$;
rollback;

begin;
set local role anon;
do $t$
declare e text;
begin
  e := t.err($s$select count(*) from public.saved_places$s$);
  perform t.report('places: an anonymous phone cannot read them', e ilike '%permission denied%', coalesce(e, 'readable'));
  e := t.err($s$insert into public.saved_places (user_id, kind, name, lat, lon) values ('00000000-0000-0000-0000-000000000002', 'home', 'X', 23.0, 72.5)$s$);
  perform t.report('places: or write them', e ilike '%permission denied%', coalesce(e, 'allowed'));
end $t$;
rollback;

do $t$
declare r text; p text; want boolean; bad text := '';
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach p in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      want := r = 'authenticated' and p in ('SELECT', 'INSERT', 'UPDATE', 'DELETE');
      if has_table_privilege(r, 'public.saved_places', p) is distinct from want then bad := bad || r || '/' || p || ' '; end if;
    end loop;
  end loop;
  perform t.report('places: table rights are exactly what the app needs', bad = '', bad);
  perform t.report('places: row level security is on', (select relrowsecurity from pg_class where oid = 'public.saved_places'::regclass));
  perform t.report('bus day: only signed-in users may call it',
    not has_function_privilege('anon', 'public.admin_bus_day(date,text)', 'execute') and has_function_privilege('authenticated', 'public.admin_bus_day(date,text)', 'execute'));
  perform t.report('bus day: it has a fixed search_path',
    exists (select 1 from pg_proc where proname = 'admin_bus_day' and proconfig::text ilike '%search_path%'));
end $t$;

-- Deleting an account deletes its saved places.
begin;
insert into public.saved_places (user_id, kind, name, lat, lon) values ('00000000-0000-0000-0000-000000000003', 'gym', 'Gym', 23.0, 72.5);
delete from auth.users where id = '00000000-0000-0000-0000-000000000003';
do $t$ begin perform t.report('places: deleting the account deletes its places', not exists (select 1 from public.saved_places where user_id = '00000000-0000-0000-0000-000000000003')); end $t$;
rollback;
