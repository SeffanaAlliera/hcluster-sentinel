import Link from 'next/link';
import { z } from 'zod';
import { requireAdminPage } from '@/lib/auth';
import { listIncidentsPage, lazyEvaluate } from '@/lib/data';
import { ACTIVE_INCIDENT_CAP, INCIDENT_PAGE_SIZE, pageCount, parsePage } from '@/lib/paging';
import { IncidentList } from '@/components/IncidentList';
import { IncidentTable } from '@/components/IncidentTable';
import { Pager } from '@/components/Pager';

type SP = { page?: string; node?: string };

export default async function IncidentsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { supabase } = await requireAdminPage();
  await lazyEvaluate();
  const nodeId = z.string().uuid().safeParse(sp.node).success ? sp.node : undefined;
  const wanted = parsePage(sp.page);
  const size = INCIDENT_PAGE_SIZE;
  const [resolved, active] = await Promise.all([   // independent queries: run together
    listIncidentsPage(supabase, { nodeId, status: 'resolved', page: wanted, pageSize: size }),
    listIncidentsPage(supabase, { nodeId, status: 'active', page: 1, pageSize: ACTIVE_INCIDENT_CAP }),
  ]);
  let { rows } = resolved; const { total } = resolved;
  const last = pageCount(total, size);
  const page = Math.min(wanted, last);
  if (page !== wanted) ({ rows } = await listIncidentsPage(supabase, { nodeId, status: 'resolved', page, pageSize: size }));
  const href = (p: number) => `/incidents?${new URLSearchParams({ ...(nodeId ? { node: nodeId } : {}), page: String(p) })}`;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-white">Incident history{nodeId && rows[0]?.nodes?.display_name ? ` — ${rows[0].nodes.display_name}` : ''}</h1>
        {nodeId && <Link href="/incidents" className="text-xs text-sky-400 hover:underline">Show all nodes</Link>}
      </div>
      <section><h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Active ({active.total})</h2><div className="card"><IncidentList items={active.rows} showNode={!nodeId} empty="No active incidents." />{active.total > active.rows.length && <p className="border-t border-ink-700 px-4 py-2 text-xs text-slate-500">Showing the {active.rows.length} most recent of {active.total} active incidents.</p>}</div></section>
      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">Resolved ({total})</h2>
        <div className="card"><IncidentTable items={rows} showNode={!nodeId} /><Pager page={page} last={last} total={total} size={size} href={href} /></div>
      </section>
    </div>
  );
}
