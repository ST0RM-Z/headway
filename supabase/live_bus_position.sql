-- Live bus position from riders.
--
-- One row per (signed-in rider, trip), overwritten by each new ping, so the row is always the latest.
-- Stores metres along the route and a time. Never latitude or longitude.
-- Who can read it: riders see only their own row. Everyone else gets bus_position(): one number per trip.
-- The rider's row is deleted when they end the journey; anything older than 2 hours is purged on each write.

create table public.live_pings (
  user_id uuid not null references auth.users(id) on delete cascade,
  trip_key text not null check (char_length(trip_key) between 3 and 80),
  progress real not null check (progress >= 0 and progress < 200000),
  pinged_at timestamptz not null default now(),
  primary key (user_id, trip_key)
);
create index live_pings_trip on public.live_pings (trip_key, pinged_at);
alter table public.live_pings enable row level security;

-- A rider may read, write and delete only their own row (updates need to see the row). Nobody sees anyone else's.
create policy "own ping read" on public.live_pings for select to authenticated using (user_id = auth.uid());
create policy "own ping insert" on public.live_pings for insert to authenticated with check (user_id = auth.uid());
create policy "own ping update" on public.live_pings for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own ping delete" on public.live_pings for delete to authenticated using (user_id = auth.uid());

-- At most one update per rider per trip every 5 seconds; stale rows are purged on each write.
create or replace function public.guard_ping() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.pinged_at > now() - interval '5 seconds' then
    raise exception 'too fast' using errcode = 'P0001';
  end if;
  new.pinged_at := now();
  delete from public.live_pings where pinged_at < now() - interval '2 hours';
  return new;
end $$;
create trigger live_pings_guard before insert or update on public.live_pings for each row execute function public.guard_ping();

-- One position per trip: the middle of riders seen in the last 2 minutes, after dropping anyone more than
-- 400 m from that middle. Any number of riders on the same bus gives one answer.
create or replace function public.bus_position(p_trip text) returns json
language sql security definer set search_path = public as $$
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
$$;
revoke all on function public.bus_position(text) from public, anon;
grant execute on function public.bus_position(text) to anon, authenticated;
