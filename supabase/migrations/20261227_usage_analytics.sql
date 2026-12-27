-- Active users (day, week, month), new users, peak hours and the path from opening to riding.
-- Safe to run twice. Only widens what events accepts, so older copies of the app keep working.
begin;

alter table public.events drop constraint if exists events_name_check;
alter table public.events add constraint events_name_check check (name in
  ('app_open', 'search_empty', 'trip_planned', 'no_trip', 'line_open', 'ride_go', 'day_first', 'week_first', 'month_first', 'first_ever'));

-- Each phone sends day_first, week_first and month_first once per India day, week and month, so counting rows counts phones.
create or replace function public.admin_usage(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $f$
declare
  from_ts timestamptz := now() - make_interval(days => greatest(1, least(p_days, 365)));
  v_now   timestamp := now() at time zone 'Asia/Kolkata';
  v_today timestamptz := date_trunc('day', v_now) at time zone 'Asia/Kolkata';
  v_week  timestamptz := date_trunc('week', v_now) at time zone 'Asia/Kolkata';
  v_month timestamptz := date_trunc('month', v_now) at time zone 'Asia/Kolkata';
begin
  if not public.is_admin() then raise exception 'not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'today', (select count(*) from public.events where name = 'day_first' and created_at >= v_today),
    'week', (select count(*) from public.events where name = 'week_first' and created_at >= v_week),
    'month', (select count(*) from public.events where name = 'month_first' and created_at >= v_month),
    'new_users', (select count(*) from public.events where name = 'first_ever' and created_at >= from_ts),
    'by_day', coalesce((select jsonb_agg(x order by x.day) from (
        select (created_at at time zone 'Asia/Kolkata')::date as day,
               count(*) filter (where name = 'day_first')::int as active, count(*) filter (where name = 'first_ever')::int as new
        from public.events where name in ('day_first', 'first_ever') and created_at >= from_ts group by 1) x), '[]'::jsonb),
    'by_hour', coalesce((select jsonb_agg(x order by x.hour) from (
        select extract(hour from created_at at time zone 'Asia/Kolkata')::int as hour, count(*)::int as n
        from public.events where name = 'app_open' and created_at >= from_ts group by 1) x), '[]'::jsonb),
    'by_weekday', coalesce((select jsonb_agg(x order by x.dow) from (
        select extract(isodow from created_at at time zone 'Asia/Kolkata')::int as dow, count(*)::int as n
        from public.events where name = 'app_open' and created_at >= from_ts group by 1) x), '[]'::jsonb),
    'funnel', (select jsonb_build_object(
        'opened', count(*) filter (where opened),
        'searched', count(*) filter (where opened and searched),
        'planned', count(*) filter (where opened and planned),
        'rode', count(*) filter (where opened and planned and rode))
      from (
        select session_id, bool_or(name = 'app_open') as opened, bool_or(name in ('trip_planned', 'no_trip')) as searched,
               bool_or(name = 'trip_planned') as planned, bool_or(name = 'ride_go') as rode
        from public.events where created_at >= from_ts group by session_id) s));
end
$f$;
revoke execute on function public.admin_usage(integer) from public, anon;
grant execute on function public.admin_usage(integer) to authenticated;

commit;
