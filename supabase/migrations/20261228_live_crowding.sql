-- How full each bus or train is right now, from the riders on it. Safe to run twice.
-- Apply BEFORE releasing the app that sends trip_key, or those answers are refused.
begin;

alter table public.ride_reports add column if not exists trip_key text check (trip_key is null or char_length(trip_key) <= 80);
-- When the rider tapped, which can be earlier than when a phone without signal managed to send it.
alter table public.ride_reports add column if not exists answered_at timestamptz;
create index if not exists ride_reports_trip on public.ride_reports (trip_key, created_at desc) where trip_key is not null;

-- For up to 10 trips: the space riders reported in the last 15 minutes. One vote per phone (its latest),
-- newer votes weigh more. Returns only a level, a count, an age and the stop, never anything about a phone.
create or replace function public.trip_crowding(p_trips text[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $f$
  with latest as (
    select distinct on (trip_key, device_id) trip_key, crowding, stop_id, least(coalesce(answered_at, created_at), created_at) as at
    from public.ride_reports
    where trip_key = any (p_trips[1:10]) and crowding is not null and created_at > now() - interval '15 minutes'
    order by trip_key, device_id, least(coalesce(answered_at, created_at), created_at) desc
  ), fresh as (
    select *, greatest(extract(epoch from (at - (now() - interval '15 minutes'))), 0)::numeric as weight from latest
    where at > now() - interval '15 minutes'
  )
  select coalesce(jsonb_object_agg(trip_key, one), '{}'::jsonb) from (
    select trip_key, jsonb_build_object(
      'level', round(sum(crowding * weight) / nullif(sum(weight), 0)),
      'riders', count(*),
      'age', floor(extract(epoch from (now() - max(at))))::int,
      'stop', (array_agg(stop_id order by at desc))[1]) as one
    from fresh group by trip_key having sum(weight) > 0) x;
$f$;
revoke execute on function public.trip_crowding(text[]) from public;
grant execute on function public.trip_crowding(text[]) to anon, authenticated;

commit;
