-- Headway: the public schema as it was live on 2026-12-23, BEFORE the hardening migration.
-- Rebuilt from read-only queries on the live project (columns, constraints, indexes, policies, triggers,
-- grants, function bodies), not from pg_dump, because the project was edited in the Supabase dashboard.
-- Not included: the storage bucket 'avatars' and its four policies on storage.objects (see docs).
-- supabase/live_bus_position.sql is the history of live_pings; this file is the full picture.
create table public.admins (email text primary key check (email = lower(email)));
create table public.events (id bigint generated always as identity primary key, created_at timestamptz not null default now(), session_id uuid not null, name text not null check (name in ('app_open','search_empty','trip_planned','no_trip','line_open','ride_go')), q text check (q is null or char_length(q)<=60), ok boolean);
create table public.live_pings (user_id uuid not null references auth.users(id) on delete cascade, trip_key text not null check (char_length(trip_key) between 3 and 80), progress real not null check (progress>=0 and progress<200000), pinged_at timestamptz not null default now(), primary key (user_id, trip_key));
create table public.profiles (user_id uuid primary key references auth.users(id) on delete cascade, username text not null check (username ~ '^[A-Za-z0-9_.]{3,20}$'), avatar text not null default 'bus' check (avatar in ('bus','brts','metro','walk','nearby','go','photo')), photo_url text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.ride_reports (id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(), device_id uuid not null, route_id text not null check (char_length(route_id) between 1 and 64), stop_id text check (stop_id is null or char_length(stop_id)<=64), crowding smallint check (crowding between 1 and 4), ride smallint check (ride between 1 and 3), timing smallint check (timing between 1 and 3), cleanliness smallint check (cleanliness between 1 and 3), check (crowding is not null or ride is not null or timing is not null or cleanliness is not null));

CREATE OR REPLACE FUNCTION public.admin_analytics(p_days integer DEFAULT 14)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare from_ts timestamptz := now() - make_interval(days => greatest(1, least(p_days, 365)));
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'visits', (select count(distinct session_id) from public.events where created_at >= from_ts and name = 'app_open'),
    'by_day', coalesce((select jsonb_agg(x order by x.day) from (
        select (created_at at time zone 'Asia/Kolkata')::date as day, count(distinct session_id)::int as visits from public.events where created_at >= from_ts and name = 'app_open' group by 1) x), '[]'::jsonb),
    'counts', coalesce((select jsonb_object_agg(name, n) from (select name, count(*)::int as n from public.events where created_at >= from_ts group by name) c), '{}'::jsonb),
    'trips', jsonb_build_object(
        'found', (select count(*) from public.events where created_at >= from_ts and name = 'trip_planned'),
        'none', (select count(*) from public.events where created_at >= from_ts and name = 'no_trip')),
    'empty_searches', coalesce((select jsonb_agg(x order by x.n desc) from (
        select lower(btrim(q)) as q, count(*)::int as n, count(distinct session_id)::int as visits from public.events
        where created_at >= from_ts and name = 'search_empty' and q is not null group by 1 order by 2 desc limit 50) x), '[]'::jsonb)
  );
end $function$;

CREATE OR REPLACE FUNCTION public.admin_overview(p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare from_ts timestamptz := now() - make_interval(days => greatest(1, least(p_days, 365)));
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'total', (select count(*) from public.ride_reports where created_at >= from_ts),
    'phones', (select count(distinct device_id) from public.ride_reports where created_at >= from_ts),
    'by_line', coalesce((select jsonb_agg(x order by x.reports desc) from (
        select route_id, count(*)::int as reports, count(distinct device_id)::int as phones,
               round(avg(crowding),1) as crowding, round(avg(ride),1) as ride, round(avg(timing),1) as timing, round(avg(cleanliness),1) as cleanliness,
               round(avg((crowding >= 3)::int)::numeric, 2) as crowded_share
        from public.ride_reports where created_at >= from_ts group by route_id) x), '[]'::jsonb),
    'by_day', coalesce((select jsonb_agg(x order by x.day) from (
        select (created_at at time zone 'Asia/Kolkata')::date as day, count(*)::int as reports from public.ride_reports where created_at >= from_ts group by 1) x), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(x) from (
        select created_at, route_id, stop_id, crowding, ride, timing, cleanliness from public.ride_reports order by created_at desc limit 50) x), '[]'::jsonb)
  );
end $function$;

CREATE OR REPLACE FUNCTION public.bus_position(p_trip text)
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with fresh as (
    select progress, pinged_at from live_pings where trip_key = p_trip and pinged_at > now() - interval '120 seconds'
  ), mid as (
    select percentile_cont(0.5) within group (order by progress) as m from fresh
  ), kept as (
    select * from fresh, mid where abs(progress - mid.m) <= 400
  )
  select case when (select count(*) from kept) = 0 then null else json_build_object(
    'progress', (select round((percentile_cont(0.5) within group (order by progress))::numeric) from kept),
    'riders', (select count(*) from kept),
    'age', (select extract(epoch from now() - max(pinged_at))::int from kept)
  ) end;
$function$;

CREATE OR REPLACE FUNCTION public.guard_ping()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if tg_op = 'UPDATE' and old.pinged_at > now() - interval '5 seconds' then
    raise exception 'too fast' using errcode = 'P0001';
  end if;
  new.pinged_at := now();
  delete from public.live_pings where pinged_at < now() - interval '2 hours';
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.admins where email = lower(coalesce(auth.jwt() ->> 'email', '')));
$function$;

CREATE OR REPLACE FUNCTION public.limit_events()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select count(*) from public.events where session_id = new.session_id and created_at > now() - interval '1 hour') >= 300 then
    raise exception 'too many events' using errcode = 'P0001';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.limit_ride_reports()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select count(*) from public.ride_reports where device_id = new.device_id and created_at > now() - interval '1 hour') >= 12
     or (select count(*) from public.ride_reports where device_id = new.device_id and route_id = new.route_id and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'too many reports' using errcode = 'P0001';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.line_summary(p_route text)
 RETURNS TABLE(reports integer, crowding_avg numeric, ride_avg numeric, timing_avg numeric, cleanliness_avg numeric, crowded_share numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with r as (select * from public.ride_reports where route_id = p_route and created_at > now() - interval '14 days'),
       n as (select count(distinct device_id)::int as c from r)
  select n.c, round(avg(crowding),1), round(avg(ride),1), round(avg(timing),1), round(avg(cleanliness),1),
         round(avg((crowding >= 3)::int)::numeric, 2)
  from r, n where n.c >= 5 group by n.c;
$function$;

CREATE OR REPLACE FUNCTION public.touch_profile()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
begin new.updated_at := now(); return new; end $function$;

create unique index profiles_username_key on public.profiles (lower(username));
create index live_pings_trip on public.live_pings (trip_key, pinged_at);
create index events_time on public.events (created_at desc);
create index events_name_time on public.events (name, created_at desc);
create index ride_reports_route_time on public.ride_reports (route_id, created_at desc);
alter table public.admins enable row level security; alter table public.events enable row level security; alter table public.live_pings enable row level security; alter table public.profiles enable row level security; alter table public.ride_reports enable row level security;
create policy "admins read events" on public.events for select to authenticated using (public.is_admin());
create policy "anyone can add an event" on public.events for insert to anon, authenticated with check (true);
create policy "own ping read" on public.live_pings for select to authenticated using (user_id = auth.uid());
create policy "own ping insert" on public.live_pings for insert to authenticated with check (user_id = auth.uid());
create policy "own ping update" on public.live_pings for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own ping delete" on public.live_pings for delete to authenticated using (user_id = auth.uid());
create policy "own profile read" on public.profiles for select to authenticated using (user_id = auth.uid());
create policy "own profile insert" on public.profiles for insert to authenticated with check (user_id = auth.uid());
create policy "own profile update" on public.profiles for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own profile delete" on public.profiles for delete to authenticated using (user_id = auth.uid());
create policy "admins read reports" on public.ride_reports for select to authenticated using (public.is_admin());
create policy "anyone can add a report" on public.ride_reports for insert to anon, authenticated with check (true);
create trigger events_limit before insert on public.events for each row execute function public.limit_events();
create trigger live_pings_guard before insert or update on public.live_pings for each row execute function public.guard_ping();
create trigger profiles_touch before update on public.profiles for each row execute function public.touch_profile();
create trigger ride_reports_limit before insert on public.ride_reports for each row execute function public.limit_ride_reports();
-- Supabase default grants (what the live database has)
grant all on all tables in schema public to anon, authenticated;
-- Function rights as the live project reports them: guard_ping, touch_profile, bus_position, line_summary are open to
-- everyone (the default); the two limit functions and the owner functions are not.
revoke execute on function public.limit_events(), public.limit_ride_reports() from public, anon, authenticated;
revoke execute on function public.admin_analytics(integer), public.admin_overview(integer), public.is_admin() from public, anon;
grant execute on function public.admin_analytics(integer), public.admin_overview(integer), public.is_admin() to authenticated;
grant usage on schema public to anon, authenticated;
