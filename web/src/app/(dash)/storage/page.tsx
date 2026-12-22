import Link from 'next/link';
import { cookies } from 'next/headers';
import { requireAdminPage } from '@/lib/auth';
import { listNodes, lazyEvaluate } from '@/lib/data';
import { bytes, pct } from '@/lib/format';
import { NODE_SORT_COOKIE, parseNodeSort, sortNodes } from '@/lib/sort';
import { driveHealth, sumVolumes, volumes, type DriveHealth } from '@/lib/storage';
import { NodeSortSelect } from '@/components/NodeSortSelect';
import { StatCard } from '@/components/StatCard';
import { StatusBadge } from '@/components/StatusBadge';
import { UsageBar } from '@/components/UsageBar';

const HEALTH: Record<DriveHealth, { status: string; label: string }> = {
  good: { status: 'operational', label: 'Good' },
  warning: { status: 'degraded', label: 'Warning' },
  failing: { status: 'down', label: 'Failing' },
  unknown: { status: 'unknown', label: 'Unknown' },
};
const TYPE = { hdd: 'HDD', ssd: 'SSD', nvme: 'NVMe', usb: 'USB', emmc: 'eMMC', virtual: 'Virtual' } as const;
const COLS = ['Drive', 'Type', 'Capacity', 'Health', 'Temp', 'Life used', 'Powered on', 'Mounted at'];

export default async function StoragePage() {
  const { supabase } = await requireAdminPage();
  await lazyEvaluate();
  const sort = parseNodeSort((await cookies()).get(NODE_SORT_COOKIE)?.value);
  const nodes = sortNodes(await listNodes(supabase), sort).map((n) => {
    const stale = !n.enabled || n.effective === 'offline' || n.effective === 'unknown';
    return {
      node: n, stale,
      vols: volumes(n.latest, n.storage),
      disks: (n.storage?.drives ?? []).map((d) => ({ ...d, ...driveHealth(d) })),
    };
  });
  const live = nodes.filter((n) => !n.stale);
  const pool = sumVolumes(live.flatMap((n) => n.vols));
  const disks = live.flatMap((n) => n.disks);
  const raw = disks.filter((d) => d.type !== 'virtual').reduce((a, d) => a + d.size_bytes, 0);
  const attention = nodes.flatMap((n) => n.disks.filter((d) => d.health === 'warning' || d.health === 'failing').map((d) => ({ ...d, node: n.node })));
  const good = disks.filter((d) => d.health === 'good').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold text-white">Storage</h1>
          <p className="mt-1 text-xs text-slate-500">Totals cover {live.length} of {nodes.length} nodes (those reporting now). The pool adds up mounted filesystems and LVM thin pools; raw capacity counts every physical drive, mounted or not.</p>
        </div>
        {nodes.length > 1 && <NodeSortSelect current={sort} />}
      </div>

      <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="Pool size" value={pool.total ? bytes(pool.total) : '—'} />
        <StatCard label="Used" value={pool.total ? bytes(pool.used) : '—'} />
        <StatCard label="Free" value={pool.total ? bytes(pool.available) : '—'} />
        <StatCard label="Raw drive capacity" value={raw ? bytes(raw) : '—'} />
        <StatCard label="Drives healthy" value={disks.length ? `${good} / ${disks.length}` : '—'} tone={attention.length ? 'warn' : disks.length && good === disks.length ? 'good' : undefined} />
      </section>

      {pool.total > 0 && (
        <section className="card p-4">
          <div className="mb-2 flex justify-between text-sm text-slate-300"><span>Overall pool usage</span><span className="font-mono">{pct(pool.percent)}</span></div>
          <UsageBar percent={pool.percent} label="Overall pool usage" />
        </section>
      )}

      {attention.length > 0 && (
        <section role="alert" className="card border-amber-500/40 p-4 text-sm">
          <h2 className="font-semibold text-amber-300">Drives needing attention</h2>
          <ul className="mt-2 space-y-1 text-slate-300">
            {attention.map((d) => <li key={`${d.node.id}-${d.name}`}><Link href={`#node-${d.node.id}`} className="text-slate-100 hover:underline">{d.node.display_name}</Link> · <span className="font-mono">{d.name}</span> {d.model}: {d.reasons.join(', ')}</li>)}
          </ul>
        </section>
      )}

      {!nodes.length && <p className="card p-6 text-sm text-slate-400">No nodes yet.</p>}
      {nodes.map(({ node: n, stale, vols, disks: list }) => {
        const sum = sumVolumes(vols);
        return (
          <section key={n.id} id={`node-${n.id}`} className="scroll-mt-20 space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-300"><Link href={`/nodes/${n.id}`} className="hover:underline">{n.display_name}</Link></h2>
              <StatusBadge status={n.enabled ? n.effective : 'disabled'} small />
              {sum.total > 0 && <span className="font-mono text-xs text-slate-400">{bytes(sum.used)} used of {bytes(sum.total)} · {bytes(sum.available)} free</span>}
              {stale && <span className="text-xs text-amber-300">Not reporting. Last known values, excluded from totals.</span>}
            </div>
            <div className={`space-y-2 ${stale ? 'opacity-50' : ''}`}>
              <div className="card grid gap-x-8 gap-y-3 p-4 md:grid-cols-2">
                {vols.map((v) => (
                  <div key={`${v.kind}-${v.name}`}>
                    <div className="mb-1 flex justify-between gap-3 text-xs text-slate-400">
                      <span className="truncate font-mono text-slate-200">{v.name}{v.kind === 'thin pool' && <span className="text-slate-500"> · thin pool</span>}</span>
                      <span className="whitespace-nowrap font-mono">{bytes(v.used)} / {bytes(v.total)} · {pct(v.percent)}</span>
                    </div>
                    <UsageBar percent={v.percent} label={`${n.display_name} ${v.name} usage`} />
                  </div>
                ))}
                {!vols.length && <p className="text-sm text-slate-500">No volume usage reported yet.</p>}
              </div>
              {!n.storage && <p className="card p-4 text-sm text-slate-400">No drive list yet. Update the agent on this node: <span className="font-mono text-slate-200">git pull &amp;&amp; sudo bash agent/update.sh</span></p>}
              {n.storage && n.storage.smart_status !== 'ok' && (
                <p className="card p-3 text-sm text-amber-300">
                  {n.storage.smart_status === 'no_smartctl'
                    ? <>Drive health needs smartmontools: <span className="font-mono">sudo apt install smartmontools && sudo systemctl start hcluster-smart</span></>
                    : <>Drive health has not been read yet. Check <span className="font-mono">systemctl status hcluster-smart.timer</span> on this node.</>}
                </p>
              )}
              {n.storage && (
                <div className="card overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs uppercase tracking-wide text-slate-500"><tr>{COLS.map((h) => <th key={h} className="whitespace-nowrap px-4 py-2 font-medium">{h}</th>)}</tr></thead>
                    <tbody>
                      {list.map((d) => (
                        <tr key={d.name} className="border-t border-ink-700 align-top text-slate-200">
                          <td className="px-4 py-2"><span className="font-mono">{d.name}</span><div className="text-xs text-slate-500">{d.model || 'Unknown model'}</div></td>
                          <td className="px-4 py-2">{TYPE[d.type]}</td>
                          <td className="whitespace-nowrap px-4 py-2 font-mono">{bytes(d.size_bytes)}</td>
                          <td className="px-4 py-2">
                            <StatusBadge status={HEALTH[d.health].status} label={HEALTH[d.health].label} small />
                            {d.reasons.length > 0 && <div className="mt-1 text-xs text-amber-300">{d.reasons.join(', ')}</div>}
                            {d.smart === 'standby' && <div className="mt-1 text-xs text-slate-500">asleep, last reading</div>}
                            {d.smart === 'unsupported' && <div className="mt-1 text-xs text-slate-500">no SMART data</div>}
                          </td>
                          <td className="px-4 py-2 font-mono">{d.temperature_c != null ? `${d.temperature_c}°C` : '—'}</td>
                          <td className="px-4 py-2 font-mono">{d.wear_percent != null ? `${d.wear_percent}%` : '—'}</td>
                          <td className="whitespace-nowrap px-4 py-2 font-mono">{d.power_on_hours != null ? `${d.power_on_hours.toLocaleString('en-US')} h` : '—'}</td>
                          <td className="px-4 py-2 font-mono text-xs">{d.mounts.join(', ') || <span className="text-slate-500">not mounted directly</span>}</td>
                        </tr>
                      ))}
                      {!list.length && <tr><td colSpan={COLS.length} className="px-4 py-4 text-center text-slate-500">No physical drives visible.</td></tr>}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
