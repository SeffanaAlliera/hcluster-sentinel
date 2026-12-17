import Link from 'next/link';
import { cookies } from 'next/headers';
import { requireAdminPage } from '@/lib/auth';
import { listNodes, listServices, lazyEvaluate } from '@/lib/data';
import { NODE_SORT_COOKIE, parseNodeSort, sortNodes } from '@/lib/sort';
import { ServiceTable } from '@/components/ServiceTable';
import { StatusBadge } from '@/components/StatusBadge';
import { NodeSortSelect } from '@/components/NodeSortSelect';
import { VmList } from '@/components/VmList';

export default async function ServicesPage() {
  const { supabase } = await requireAdminPage();
  await lazyEvaluate();
  const [rows, allNodes] = await Promise.all([listServices(supabase), listNodes(supabase)]);
  const sort = parseNodeSort((await cookies()).get(NODE_SORT_COOKIE)?.value);
  const nodes = sortNodes(allNodes, sort);
  const order = { down: 0, degraded: 1, unknown: 2, operational: 3 } as const;
  rows.sort((a, b) => order[a.effective] - order[b.effective] || a.name.localeCompare(b.name));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold text-white">Services</h1>
        {nodes.length > 1 && <NodeSortSelect current={sort} />}
      </div>
      {!nodes.length && <p className="card p-6 text-sm text-slate-400">No nodes yet.</p>}
      {nodes.map((n) => (
        <section key={n.id}>
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-300"><Link href={`/nodes/${n.id}`} className="hover:underline">{n.display_name}</Link></h2>
            <StatusBadge status={n.enabled ? n.effective : 'disabled'} small />
            <span className="font-mono text-xs text-slate-500">{n.lan_ip ?? <Link href={`/nodes/${n.id}`} className="text-amber-300 hover:underline">set LAN IP to enable links</Link>}</span>
            {n.vms && n.lan_ip && <a href={`https://${n.lan_ip}:8006/`} target="_blank" rel="noopener noreferrer" className="text-xs text-sky-300 hover:underline">Proxmox UI ↗</a>}
          </div>
          <div className="card"><ServiceTable rows={rows.filter((s) => s.node_id === n.id)} showNode={false} /></div>
          {n.vms && (
            <div className="card mt-2">
              <h3 className="border-b border-ink-700 px-4 py-2 text-xs font-medium uppercase tracking-wide text-slate-400">Virtual machines ({n.vms.length})</h3>
              <VmList vms={n.vms} stale={!n.enabled || n.effective === 'offline' || n.effective === 'unknown'} />
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
