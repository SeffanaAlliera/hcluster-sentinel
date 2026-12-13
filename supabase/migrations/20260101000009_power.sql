-- =====================================================================
-- Power: daily CPU energy per node. Safe to run more than once.
--
-- Raw metrics are purged after 14 days, so monthly totals need their own table. Agents send the energy used in
-- each interval as metric `cpu_energy_wh`; a trigger adds it to the node's day (in the node's own timezone).
-- A report sent twice does not count twice: the duplicate metric row is never inserted, so no trigger fires.
-- =====================================================================
create table if not exists public.energy_daily (
  node_id uuid not null references public.nodes (id) on delete cascade,
  day     date not null,
  wh      double precision not null default 0,
  primary key (node_id, day)
);

alter table public.energy_daily enable row level security;
revoke all on public.energy_daily from anon, authenticated;
grant select on public.energy_daily to authenticated, service_role;
drop policy if exists energy_daily_admin_read on public.energy_daily;
create policy energy_daily_admin_read on public.energy_daily for select to authenticated using ((select public.is_admin()));

create or replace function public.add_energy()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  insert into public.energy_daily as e (node_id, day, wh)
  select n.id, (new.ts at time zone public.safe_tz(n.timezone))::date, new.value
    from public.nodes n where n.id = new.node_id
  on conflict (node_id, day) do update set wh = e.wh + excluded.wh;
  return null;
end $$;
revoke all on function public.add_energy() from public, anon, authenticated;

drop trigger if exists metrics_add_energy on public.metrics;
create trigger metrics_add_energy after insert on public.metrics
  for each row when (new.name = 'cpu_energy_wh' and new.value > 0 and new.value < 1000)
  execute function public.add_energy();
