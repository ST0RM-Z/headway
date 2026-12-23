-- Behaviour tests for the database, run by scripts/test-sql.sh on a scratch Postgres.
-- Each block runs in its own transaction and is rolled back. Output lines start with PASS or FAIL.
-- The same file must pass after supabase/migrations/20261223_production_hardening.sql is applied.
\set ON_ERROR_STOP off
set client_min_messages = notice;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-000000000001', 'rider1@example.com'),
  ('00000000-0000-0000-0000-000000000002', 'rider2@example.com'),
  ('00000000-0000-0000-0000-000000000003', 'rider3@example.com'),
  ('00000000-0000-0000-0000-000000000004', 'rider4@example.com'),
  ('00000000-0000-0000-0000-000000000005', 'rider5@example.com');
insert into public.admins values ('owner@example.com');

create schema t;
create function t.report(name text, ok boolean, info text default '') returns void language plpgsql as $t$
begin raise notice '%: % %', case when ok then 'PASS' else 'FAIL' end, name, coalesce(info, ''); end $t$;
-- Runs a statement as the current role and returns its error message, or null when it worked.
create function t.err(stmt text) returns text language plpgsql as $t$
begin execute stmt; return null; exception when others then return sqlerrm; end $t$;
-- Test-only: make a rider's last ping look older (the guard trigger is switched off for that one update).
create function t.backdate(uid uuid, secs int) returns void language plpgsql security definer as $t$
begin
  alter table public.live_pings disable trigger live_pings_guard;
  update public.live_pings set pinged_at = pinged_at - secs * interval '1 second' where user_id = uid;
  alter table public.live_pings enable trigger live_pings_guard;
end $t$;
grant usage on schema t to anon, authenticated;
grant execute on all functions in schema t to anon, authenticated;

-- ---------------------------------------------------------------- live pings
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', true);
do $t$
declare i int; e text;
begin
  for i in 1..470 loop
    delete from public.live_pings where user_id = auth.uid();
    begin
      insert into public.live_pings (user_id, trip_key, progress) values (auth.uid(), 'D7|0|1', 100);
    exception when others then e := sqlerrm; exit;
    end;
  end loop;
  perform t.report('ping: deleting and re-inserting in a loop is capped per rider', e ilike '%rate limit%', coalesce(e, 'never blocked in 470 tries'));
end $t$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', true);
insert into public.live_pings (user_id, trip_key, progress) values (auth.uid(), 'D7|0|1', 100);
select t.backdate(auth.uid(), 10);
do $t$
declare e text; n int; k text;
begin
  e := t.err($s$insert into public.live_pings (user_id, trip_key, progress) values (auth.uid(), 'D8|0|2', 50)
                on conflict (user_id) do update set trip_key = excluded.trip_key, progress = excluded.progress$s$);
  select count(*), max(trip_key) into n, k from public.live_pings where user_id = auth.uid();
  perform t.report('ping: a rider has one active row, a new trip replaces the old one', e is null and n = 1 and k = 'D8|0|2', coalesce(e, n || ' rows, trip ' || k));
end $t$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', true);
insert into public.live_pings (user_id, trip_key, progress) values (auth.uid(), 'D7|0|1', 1000);
select t.backdate(auth.uid(), 10);
do $t$
declare e text;
begin
  e := t.err($s$update public.live_pings set progress = 150000 where user_id = auth.uid()$s$);
  perform t.report('ping: a jump no bus can make is refused', e ilike '%implausible%', coalesce(e, 'accepted a 149 km jump in 10 s'));
  perform t.backdate(auth.uid(), 10);
  e := t.err($s$update public.live_pings set progress = 1300 where user_id = auth.uid()$s$);
  perform t.report('ping: normal movement is accepted', e is null, coalesce(e, ''));
end $t$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', true);
insert into public.live_pings (user_id, trip_key, progress) values (auth.uid(), 'D7|0|1', 1000);
select t.backdate(auth.uid(), 3600);
do $t$
declare e text;
begin
  e := t.err($s$update public.live_pings set progress = 60000 where user_id = auth.uid()$s$);
  perform t.report('ping: a long gap allows a long move', e is null, coalesce(e, ''));
end $t$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', true);
insert into public.live_pings (user_id, trip_key, progress) values (auth.uid(), 'D7|0|1', 1000);
do $t$
declare e text;
begin
  e := t.err($s$update public.live_pings set progress = 1010 where user_id = auth.uid()$s$);
  perform t.report('ping: two updates within 5 seconds are refused', e ilike '%too fast%', coalesce(e, 'accepted'));
end $t$;
rollback;

begin;
insert into public.live_pings (user_id, trip_key, progress) values ('00000000-0000-0000-0000-000000000003', 'OLD|0|1', 500);
select t.backdate('00000000-0000-0000-0000-000000000003', 3 * 3600);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', true);
insert into public.live_pings (user_id, trip_key, progress) values (auth.uid(), 'D7|0|1', 100);
reset role;
do $t$
begin
  perform t.report('ping: rows older than 2 hours are cleaned up when a new rider starts, without pg_cron',
    not exists (select 1 from public.live_pings where user_id = '00000000-0000-0000-0000-000000000003'));
end $t$;
rollback;

-- ---------------------------------------------------------------- photo url
begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', true);
do $t$
declare e text;
begin
  e := t.err($s$insert into public.profiles (user_id, username, avatar, photo_url) values (auth.uid(), 'rider_one', 'photo', 'https://evil.example/pixel.png')$s$);
  perform t.report('profile: a photo url on another site is refused', e ilike '%photo_url%', coalesce(e, 'accepted'));
  delete from public.profiles where user_id = auth.uid();
  e := t.err($s$insert into public.profiles (user_id, username, avatar, photo_url) values (auth.uid(), 'rider_one', 'photo', 'https://gizesrifzmtwqzxobnny.supabase.co/storage/v1/object/public/avatars/00000000-0000-0000-0000-000000000002/avatar.jpg?v=1')$s$);
  perform t.report('profile: a photo url that points at another rider is refused', e ilike '%photo_url%', coalesce(e, 'accepted'));
  delete from public.profiles where user_id = auth.uid();
  e := t.err($s$insert into public.profiles (user_id, username, avatar, photo_url) values (auth.uid(), 'rider_one', 'photo', 'https://gizesrifzmtwqzxobnny.supabase.co/storage/v1/object/public/avatars/00000000-0000-0000-0000-000000000001/avatar.jpg?v=1798031755945')$s$);
  perform t.report('profile: the rider''s own avatar url (the form the app writes) is accepted', e is null, coalesce(e, ''));
end $t$;
rollback;

-- ---------------------------------------------------------------- least privilege
do $t$
declare r text; tb text; p text; want boolean; bad text := '';
begin
  foreach r in array array['anon', 'authenticated'] loop
    foreach tb in array array['admins', 'events', 'live_pings', 'profiles', 'ride_reports'] loop
      foreach p in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
        want := (r = 'anon' and tb in ('events', 'ride_reports') and p = 'INSERT')
             or (r = 'authenticated' and tb in ('events', 'ride_reports') and p in ('INSERT', 'SELECT'))
             or (r = 'authenticated' and tb in ('live_pings', 'profiles') and p in ('SELECT', 'INSERT', 'UPDATE', 'DELETE'));
        if has_table_privilege(r, 'public.' || tb, p) is distinct from want then bad := bad || r || '/' || tb || '/' || p || ' '; end if;
      end loop;
    end loop;
  end loop;
  perform t.report('grants: each role has exactly the table rights the app needs', bad = '', bad);
end $t$;

do $t$
declare f text; bad text := '';
begin
  foreach f in array array['guard_ping()', 'limit_events()', 'limit_ride_reports()', 'touch_profile()', 'bump_rate_limit(text,integer,interval)', 'request_ip_hash()'] loop
    if has_function_privilege('anon', 'public.' || f, 'execute') or has_function_privilege('authenticated', 'public.' || f, 'execute') then bad := bad || f || ' '; end if;
  end loop;
  perform t.report('functions: internal helpers cannot be called through the API', bad = '', bad);
  perform t.report('functions: anyone can read the aggregate bus position and line summary',
    has_function_privilege('anon', 'public.bus_position(text)', 'execute') and has_function_privilege('anon', 'public.line_summary(text)', 'execute')
    and has_function_privilege('authenticated', 'public.bus_position(text)', 'execute') and has_function_privilege('authenticated', 'public.line_summary(text)', 'execute'));
  perform t.report('functions: owner functions are for signed-in users only',
    not has_function_privilege('anon', 'public.is_admin()', 'execute') and not has_function_privilege('anon', 'public.admin_overview(integer)', 'execute')
    and has_function_privilege('authenticated', 'public.is_admin()', 'execute') and has_function_privilege('authenticated', 'public.admin_overview(integer)', 'execute'));
  perform t.report('functions: touch_profile has a fixed search_path',
    exists (select 1 from pg_proc where proname = 'touch_profile' and proconfig::text ilike '%search_path%'));
end $t$;

do $t$
begin
  perform t.report('indexes: the rate-limit lookups on events and ride_reports are indexed',
    exists (select 1 from pg_indexes where tablename = 'events' and indexdef ilike '%(session_id, created_at%')
    and exists (select 1 from pg_indexes where tablename = 'ride_reports' and indexdef ilike '%(device_id, created_at%'));
end $t$;

-- ---------------------------------------------------------------- limits by network address
begin;
set local role anon;
select set_config('request.headers', '{"cf-connecting-ip":"9.9.9.9"}', true);
do $t$
declare i int; ok int := 0; e text;
begin
  for i in 1..130 loop
    begin
      insert into public.ride_reports (device_id, route_id, crowding) values (gen_random_uuid(), 'D7', 2);
      ok := ok + 1;
    exception when others then e := sqlerrm; exit;
    end;
  end loop;
  perform t.report('reports: one network address is limited even with fresh device ids', ok = 120 and e ilike '%rate limit%', ok || ' accepted, ' || coalesce(e, 'never blocked'));
end $t$;
select set_config('request.headers', '{"cf-connecting-ip":"8.8.8.8"}', true);
do $t$
declare e text;
begin
  e := t.err($s$insert into public.ride_reports (device_id, route_id, crowding) values (gen_random_uuid(), 'D7', 2)$s$);
  perform t.report('reports: a different network address is not affected', e is null, coalesce(e, ''));
end $t$;
rollback;

begin;
set local role anon;
select set_config('request.headers', '{}', true);
do $t$
declare i int; ok int := 0; e text;
begin
  for i in 1..130 loop
    begin
      insert into public.ride_reports (device_id, route_id, crowding) values (gen_random_uuid(), 'D7', 2);
      ok := ok + 1;
    exception when others then e := sqlerrm; exit;
    end;
  end loop;
  perform t.report('reports: with no address header there is no shared bucket that locks everyone out', ok = 130, ok || ' accepted, ' || coalesce(e, ''));
end $t$;
rollback;

begin;
set local role anon;
select set_config('request.headers', '{"cf-connecting-ip":"7.7.7.7"}', true);
do $t$
declare e text;
begin
  e := t.err($s$insert into public.events (session_id, name) select gen_random_uuid(), 'app_open' from generate_series(1, 3000)$s$);
  perform t.report('events: 3000 from one address are accepted', e is null, coalesce(e, ''));
  e := t.err($s$insert into public.events (session_id, name) select gen_random_uuid(), 'app_open' from generate_series(1, 5)$s$);
  perform t.report('events: more than 3000 from one address are refused', e ilike '%rate limit%', coalesce(e, 'accepted'));
end $t$;
rollback;

begin;
set local role anon;
select set_config('request.headers', '{}', true);
do $t$
declare e text; s uuid := gen_random_uuid();
begin
  e := t.err(format($s$insert into public.events (session_id, name) select %L, 'app_open' from generate_series(1, 300)$s$, s));
  perform t.report('events: 300 an hour for one session is still allowed', e is null, coalesce(e, ''));
  e := t.err(format($s$insert into public.events (session_id, name) values (%L, 'app_open')$s$, s));
  perform t.report('events: the 301st for one session is still refused', e ilike '%too many events%', coalesce(e, 'accepted'));
end $t$;
rollback;

begin;
set local role anon;
select set_config('request.headers', '{}', true);
do $t$
declare e text; d uuid := gen_random_uuid(); i int;
begin
  for i in 1..3 loop insert into public.ride_reports (device_id, route_id, crowding) values (d, 'D7', 2); end loop;
  e := t.err(format($s$insert into public.ride_reports (device_id, route_id, crowding) values (%L, 'D7', 2)$s$, d));
  perform t.report('reports: a 4th answer for one line from one device is still refused', e ilike '%too many reports%', coalesce(e, 'accepted'));
end $t$;
rollback;

-- ---------------------------------------------------------------- the counter itself
begin;
do $t$
declare e text; n int;
begin
  perform public.bump_rate_limit('unit', 3, interval '1 hour');
  perform public.bump_rate_limit('unit', 3, interval '1 hour');
  perform public.bump_rate_limit('unit', 3, interval '1 hour');
  e := t.err($s$select public.bump_rate_limit('unit', 3, interval '1 hour')$s$);
  perform t.report('counter: the call after the limit is refused', e ilike '%rate limit%', coalesce(e, 'accepted'));
  update public.rate_limits set expires_at = now() - interval '1 minute' where bucket = 'unit';
  e := t.err($s$select public.bump_rate_limit('unit', 3, interval '1 hour')$s$);
  perform t.report('counter: an expired bucket starts again', e is null, coalesce(e, ''));
  insert into public.rate_limits (bucket, hits, expires_at) values ('stale1', 5, now() - interval '3 days'), ('stale2', 5, now() - interval '2 days');
  perform public.bump_rate_limit('fresh-bucket', 3, interval '1 hour');
  select count(*) into n from public.rate_limits where bucket like 'stale%';
  perform t.report('counter: old expired buckets are cleaned up without pg_cron', n = 0, n || ' left');
end $t$;
rollback;

-- ---------------------------------------------------------------- things that must keep working
begin;
insert into public.live_pings (user_id, trip_key, progress) values
  ('00000000-0000-0000-0000-000000000001', 'T|1|1', 1990),
  ('00000000-0000-0000-0000-000000000002', 'T|1|1', 2000),
  ('00000000-0000-0000-0000-000000000003', 'T|1|1', 2010),
  ('00000000-0000-0000-0000-000000000004', 'T|1|1', 9000);
set local role anon;
do $t$
declare j json;
begin
  j := public.bus_position('T|1|1');
  perform t.report('live bus: median of agreeing riders, outlier dropped', (j->>'progress')::int = 2000 and (j->>'riders')::int = 3, j::text);
  perform t.report('live bus: unknown trip gives nothing', public.bus_position('nope') is null);
end $t$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001"}', true);
insert into public.live_pings (user_id, trip_key, progress) values (auth.uid(), 'D7|0|1', 100);
insert into public.profiles (user_id, username, avatar) values (auth.uid(), 'Rider_One', 'walk');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002"}', true);
do $t$
declare e text;
begin
  perform t.report('privacy: another rider sees none of my ping or profile',
    (select count(*) from public.live_pings) = 0 and (select count(*) from public.profiles) = 0);
  e := t.err($s$insert into public.profiles (user_id, username) values (auth.uid(), 'rider_one')$s$);
  perform t.report('profile: a username that differs only by case is taken', e ilike '%profiles_username_key%', coalesce(e, 'accepted'));
  e := t.err($s$insert into public.profiles (user_id, username) values ('00000000-0000-0000-0000-000000000001', 'someone_else')$s$);
  perform t.report('profile: cannot write a profile for another rider', e is not null, coalesce(e, 'accepted'));
end $t$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000005"}', true);
do $t$
declare e text;
begin
  -- what the app does on Save: insert, then the same call again as an upsert with a new avatar
  e := t.err($s$insert into public.profiles (user_id, username, avatar) values (auth.uid(), 'Saver', 'bus') on conflict (user_id) do update set username = excluded.username, avatar = excluded.avatar$s$);
  perform t.report('profile: first save works', e is null, coalesce(e, ''));
  e := t.err($s$insert into public.profiles (user_id, username, avatar) values (auth.uid(), 'Saver', 'walk') on conflict (user_id) do update set username = excluded.username, avatar = excluded.avatar$s$);
  perform t.report('profile: saving again with a new avatar works', e is null and (select avatar from public.profiles where user_id = auth.uid()) = 'walk', coalesce(e, ''));
  e := t.err($s$delete from public.profiles where user_id = auth.uid()$s$);
  perform t.report('profile: delete my profile works', e is null and not exists (select 1 from public.profiles), coalesce(e, ''));
end $t$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","email":"owner@example.com"}', true);
do $t$
declare e text;
begin
  e := t.err($s$select public.admin_overview(7)$s$);
  perform t.report('owner: the owner can still read the overview', e is null, coalesce(e, ''));
  perform t.report('owner: is_admin is true for the owner', public.is_admin());
  e := t.err($s$select count(*) from public.events$s$);
  perform t.report('owner: the owner can still read events through the policy', e is null, coalesce(e, ''));
end $t$;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000002","email":"rider2@example.com"}', true);
do $t$
declare e text;
begin
  e := t.err($s$select public.admin_overview(7)$s$);
  perform t.report('owner: a rider is refused the overview', e ilike '%not allowed%', coalesce(e, 'allowed'));
  perform t.report('owner: a rider sees no events and no reports', (select count(*) from public.events) = 0 and (select count(*) from public.ride_reports) = 0);
  e := t.err($s$select * from public.admins$s$);
  perform t.report('owner: a rider cannot read the admins table', e ilike '%permission denied%', coalesce(e, 'readable'));
end $t$;
rollback;

begin;
set local role anon;
select set_config('request.headers', '{"cf-connecting-ip":"6.6.6.6"}', true);
do $t$
declare e text;
begin
  e := t.err($s$insert into public.events (session_id, name, q) values (gen_random_uuid(), 'search_empty', 'south bopal')$s$);
  perform t.report('events: an anonymous phone can still send a usage event', e is null, coalesce(e, ''));
  e := t.err($s$select count(*) from public.events$s$);
  perform t.report('events: an anonymous phone cannot read them back', e ilike '%permission denied%', coalesce(e, 'readable'));
  e := t.err($s$truncate public.events$s$);
  perform t.report('events: an anonymous phone cannot truncate', e ilike '%permission denied%', coalesce(e, 'allowed'));
end $t$;
rollback;
