-- Headway production hardening, 2026-12-23.
-- NOT applied yet. Apply it together with the app change that sends on_conflict=user_id (see the pull request),
-- because the old app sends on_conflict=user_id,trip_key and will get an error from live_pings until it is updated.
-- Tested on a local Postgres with scripts/test-sql.sh (supabase/schema.sql + this file + supabase/tests).
begin;

-- 1. Counters for limits by network address and a global ceiling. Private: nobody can read or call these through the API.
create table if not exists public.rate_limits (
  bucket text primary key,
  hits integer not null default 1,
  expires_at timestamptz not null
);
create index if not exists rate_limits_expires on public.rate_limits (expires_at);
alter table public.rate_limits enable row level security;
revoke all on table public.rate_limits from public, anon, authenticated;

create or replace function public.bump_rate_limit(p_bucket text, p_limit integer, p_window interval)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_hits integer;
begin
  insert into public.rate_limits as r (bucket, hits, expires_at)
  values (p_bucket, 1, now() + p_window)
  on conflict (bucket) do update
    set hits = case when r.expires_at < now() then 1 else r.hits + 1 end,
        expires_at = case when r.expires_at < now() then now() + p_window else r.expires_at end
  returning r.hits into v_hits;

  -- A bucket starts once an hour per address, so this is the cheap moment to tidy up (works without pg_cron).
  if v_hits = 1 then
    delete from public.rate_limits where expires_at < now() - interval '1 day';
  end if;

  if v_hits > p_limit then
    raise exception 'rate limit exceeded' using errcode = 'P0001';
  end if;
end $$;
revoke all on function public.bump_rate_limit(text, integer, interval) from public, anon, authenticated;

-- The caller's address as a one-hour hash, never the address itself. Uses only the header set by Supabase's edge
-- (cf-connecting-ip). x-forwarded-for is not used because a caller can write its own. Returns null when the header is
-- missing, and then the per-address limit is skipped rather than putting everyone in one shared bucket.
create or replace function public.request_ip_hash()
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_headers jsonb;
  v_ip text;
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    v_headers := '{}'::jsonb;
  end;
  v_ip := nullif(btrim(coalesce(v_headers ->> 'cf-connecting-ip', '')), '');
  if v_ip is null then return null; end if;
  return encode(pg_catalog.sha256(convert_to('headway-rl:' || v_ip || ':' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD-HH24'), 'UTF8')), 'hex');
end $$;
revoke all on function public.request_ip_hash() from public, anon, authenticated;

-- 2. live_pings: one active row per rider (a new trip replaces the old one), and an index for the clean-up by age.
delete from public.live_pings a
using public.live_pings b
where a.user_id = b.user_id
  and (a.pinged_at < b.pinged_at or (a.pinged_at = b.pinged_at and a.ctid < b.ctid));
alter table public.live_pings drop constraint live_pings_pkey;
alter table public.live_pings add primary key (user_id);
create index if not exists live_pings_pinged_at on public.live_pings (pinged_at);

-- 3. The limit triggers look rows up by session / device and time on every insert: index them.
create index if not exists events_session_time on public.events (session_id, created_at desc);
create index if not exists ride_reports_device_time on public.ride_reports (device_id, created_at desc);

-- 4. A profile photo can only be this rider's own file in this project's avatars bucket.
alter table public.profiles drop constraint if exists profiles_photo_url_check;
alter table public.profiles add constraint profiles_photo_url_check check (
  photo_url is null or (
    photo_url ~ '^https://gizesrifzmtwqzxobnny\.supabase\.co/storage/v1/object/public/avatars/[0-9a-f-]{36}/avatar\.jpg(\?v=[0-9]+)?$'
    and position(user_id::text in photo_url) > 0
  )
);

-- 5. guard_ping: every write (insert or update) counts toward an hourly cap per rider, which also closes the
--    delete-then-insert way round the 5 second rule; updates cannot move faster than a bus could; old rows are
--    cleaned up when a new rider starts (indexed range delete, no longer on every update).
create or replace function public.guard_ping()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_elapsed double precision;
begin
  perform public.bump_rate_limit('ping:' || new.user_id::text || ':' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD-HH24'), 450, interval '2 hours');

  if tg_op = 'UPDATE' then
    v_elapsed := extract(epoch from (now() - old.pinged_at));
    if v_elapsed < 5 then
      raise exception 'too fast' using errcode = 'P0001';
    end if;
    -- about 126 km/h plus 500 m of GPS wobble
    if old.trip_key = new.trip_key and abs(new.progress - old.progress) > greatest(500.0, v_elapsed * 35.0) then
      raise exception 'implausible jump' using errcode = 'P0001';
    end if;
  else
    delete from public.live_pings where pinged_at < now() - interval '2 hours';
  end if;

  new.pinged_at := now();
  return new;
end $$;

-- 6. touch_profile: fix its search_path (it only sets updated_at).
alter function public.touch_profile() set search_path = '';

-- 7. The two limit triggers keep their per-session and per-device rules and add a per-address limit and a global ceiling.
create or replace function public.limit_events()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_ip text;
begin
  if (select count(*) from public.events where session_id = new.session_id and created_at > now() - interval '1 hour') >= 300 then
    raise exception 'too many events' using errcode = 'P0001';
  end if;
  v_ip := public.request_ip_hash();
  if v_ip is not null then perform public.bump_rate_limit('ev_ip:' || v_ip, 3000, interval '2 hours'); end if;
  perform public.bump_rate_limit('ev_all:' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD-HH24'), 50000, interval '2 hours');
  return new;
end $$;

create or replace function public.limit_ride_reports()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_ip text;
begin
  if (select count(*) from public.ride_reports where device_id = new.device_id and created_at > now() - interval '1 hour') >= 12
     or (select count(*) from public.ride_reports where device_id = new.device_id and route_id = new.route_id and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'too many reports' using errcode = 'P0001';
  end if;
  v_ip := public.request_ip_hash();
  if v_ip is not null then perform public.bump_rate_limit('rr_ip:' || v_ip, 120, interval '2 hours'); end if;
  perform public.bump_rate_limit('rr_all:' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD-HH24'), 5000, interval '2 hours');
  return new;
end $$;

-- 8. Least privilege. Row level security stays on as the second lock.
revoke all on table public.admins, public.events, public.live_pings, public.profiles, public.ride_reports from public, anon, authenticated;
grant insert on table public.events to anon, authenticated;
grant select on table public.events to authenticated;
grant insert on table public.ride_reports to anon, authenticated;
grant select on table public.ride_reports to authenticated;
grant select, insert, update, delete on table public.live_pings to authenticated;
grant select, insert, update, delete on table public.profiles to authenticated;

revoke all on function public.guard_ping() from public, anon, authenticated;
revoke all on function public.limit_events() from public, anon, authenticated;
revoke all on function public.limit_ride_reports() from public, anon, authenticated;
revoke all on function public.touch_profile() from public, anon, authenticated;
revoke all on function public.bus_position(text) from public, anon, authenticated;
grant execute on function public.bus_position(text) to anon, authenticated;
revoke all on function public.line_summary(text) from public, anon, authenticated;
grant execute on function public.line_summary(text) to anon, authenticated;

-- 9. Scheduled clean-up, only if the pg_cron extension has been switched on (Dashboard > Database > Extensions).
--    It is not on today, so this block does nothing yet. Nothing depends on it: counters and old pings tidy themselves.
do $job$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('headway_purge_pings', 'headway_purge_old_events');
    perform cron.schedule('headway_purge_pings', '*/10 * * * *', $q$delete from public.live_pings where pinged_at < now() - interval '2 hours'$q$);
    perform cron.schedule('headway_purge_old_events', '17 3 * * *', $q$delete from public.events where created_at < now() - interval '95 days'$q$);
  end if;
end $job$;

commit;
