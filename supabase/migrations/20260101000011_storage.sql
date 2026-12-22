-- Latest drive inventory, health and LVM thin pools per node (Storage tab). Safe to run more than once.
-- After running this, RE-RUN 20260101000003_functions.sql (create-or-replace) so ingest stores it.
alter table public.nodes add column if not exists storage jsonb;      -- null = the agent has not reported it yet
alter table public.nodes add column if not exists storage_at timestamptz;
