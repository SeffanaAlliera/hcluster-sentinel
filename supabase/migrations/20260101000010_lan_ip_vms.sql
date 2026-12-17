-- =====================================================================
-- Node LAN address (for web GUI links) and the latest list of running VMs. Safe to run more than once.
-- After running this, RE-RUN 20260101000003_functions.sql (create-or-replace) so ingest stores the VM list.
-- =====================================================================
alter table public.nodes add column if not exists lan_ip text;       -- set by an admin in the dashboard
alter table public.nodes add column if not exists vms jsonb;         -- null = not a VM host
alter table public.nodes add column if not exists vms_at timestamptz;
