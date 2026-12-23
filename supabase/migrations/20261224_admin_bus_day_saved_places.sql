-- Owner's "buses by day" view and riders' saved places (home, work, gym).
-- NOT applied to production yet. Safe to run twice. Tested by scripts/test-sql.sh.
begin;

-- ---------------------------------------------------------------- saved places
-- Each rider can keep one home, one work and one gym. Only that rider can read or change them:
-- the owner dashboard, the aggregate functions and every other rider see nothing of this table.
create table if not exists public.saved_places (
  user_id    uuid not null references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('home', 'work', 'gym')),
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  -- A box around Ahmedabad and Gandhinagar. NaN is never "between", so it is refused too.
  lat        double precision not null check (lat between 22.7 and 23.4),
  lon        double precision not null check (lon between 72.2 and 73.0),
  created_at timestamptz not null default now(),
  primary key (user_id, kind)
);
alter table public.saved_places enable row level security;
drop policy if exists saved_places_own on public.saved_places;
create policy saved_places_own on public.saved_places for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.saved_places from public, anon, authenticated;
grant select, insert, update, delete on public.saved_places to authenticated;

-- ---------------------------------------------------------------- buses by day
-- One IST day, optionally narrowed to the stop where riders gave their answers.
-- Lines opened and journeys started carry no stop, so they are only returned for the whole day.
create or replace function public.admin_bus_day(p_day date default null, p_stop text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $f$
declare
  v_day  date := coalesce(p_day, (now() at time zone 'Asia/Kolkata')::date);
  v_from timestamptz := v_day::timestamp at time zone 'Asia/Kolkata';
  v_to   timestamptz := (v_day + 1)::timestamp at time zone 'Asia/Kolkata';
  v_stop text := nullif(btrim(p_stop), '');
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  if char_length(v_stop) > 64 then raise exception 'stop is too long' using errcode = '22001'; end if;
  return jsonb_build_object(
    'day', v_day,
    'stop', v_stop,
    'by_line', coalesce((
      select jsonb_agg(jsonb_build_object(
          'route_id', coalesce(rr.route_id, ev.route_id),
          'reports', coalesce(rr.reports, 0), 'phones', coalesce(rr.phones, 0),
          'crowding', rr.crowding, 'ride', rr.ride, 'timing', rr.timing, 'cleanliness', rr.cleanliness,
          'crowded_share', rr.crowded_share,
          'opens', case when v_stop is null then coalesce(ev.opens, 0) end,
          'rides', case when v_stop is null then coalesce(ev.rides, 0) end)
        order by coalesce(rr.reports, 0) desc, coalesce(ev.opens, 0) desc, coalesce(rr.route_id, ev.route_id))
      from (
        select route_id, count(*)::int as reports, count(distinct device_id)::int as phones,
               round(avg(crowding)::numeric, 1) as crowding, round(avg(ride)::numeric, 1) as ride,
               round(avg(timing)::numeric, 1) as timing, round(avg(cleanliness)::numeric, 1) as cleanliness,
               case when count(crowding) > 0 then round(count(*) filter (where crowding >= 3)::numeric / count(crowding), 2) end as crowded_share
        from public.ride_reports
        where created_at >= v_from and created_at < v_to and (v_stop is null or stop_id = v_stop)
        group by route_id) rr
      full join (
        select q as route_id, count(*) filter (where name = 'line_open')::int as opens, count(*) filter (where name = 'ride_go')::int as rides
        from public.events
        where v_stop is null and created_at >= v_from and created_at < v_to and name in ('line_open', 'ride_go') and q is not null
        group by q) ev on ev.route_id = rr.route_id), '[]'::jsonb),
    'by_hour', coalesce((
      select jsonb_agg(jsonb_build_object('hour', x.hr, 'reports', x.n) order by x.hr)
      from (
        select extract(hour from created_at at time zone 'Asia/Kolkata')::int as hr, count(*)::int as n
        from public.ride_reports
        where created_at >= v_from and created_at < v_to and (v_stop is null or stop_id = v_stop)
        group by 1) x), '[]'::jsonb));
end
$f$;
revoke execute on function public.admin_bus_day(date, text) from public, anon;
grant execute on function public.admin_bus_day(date, text) to authenticated;

commit;
