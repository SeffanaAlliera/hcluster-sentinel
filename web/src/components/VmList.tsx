import type { VmRow } from '@/lib/status';
import { bytes, duration, pct } from '@/lib/format';
import { vmGuiUrl } from '@/lib/links';

/** Running VMs of one host. `stale` = the host is not reporting, so the list is only the last one seen. */
export function VmList({ vms, stale }: { vms: VmRow[]; stale: boolean }) {
  if (!vms.length) return <p className="px-4 py-4 text-sm text-slate-400">No running virtual machines.</p>;
  return (
    <ul className={`divide-y divide-ink-700 ${stale ? 'opacity-50' : ''}`}>
      {stale && <li className="px-4 py-2 text-xs text-amber-300">This node is not reporting. Showing the last known VMs.</li>}
      {vms.map((v) => (
        <li key={v.vmid} className="px-4 py-3 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-medium text-slate-100">{v.name || 'VM'}</span>
            <span className="font-mono text-xs text-slate-500">{v.vmid === v.name ? '' : `ID ${v.vmid} · `}{v.ips[0] ?? 'IP not detected'}</span>
            <span className="ml-auto text-xs text-slate-400">CPU {pct(v.cpu_percent)} of {v.vcpus} vCPU · RAM {bytes(v.mem_used_bytes)} / {bytes(v.mem_total_bytes)} · up {duration(v.uptime_seconds)}</span>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {v.services.map((s) => {
              const url = vmGuiUrl(s, v.ips[0]);
              const chip = 'rounded-md border border-ink-600 px-2 py-0.5 text-xs';
              return url
                ? <a key={s.port} href={url} target="_blank" rel="noopener noreferrer" className={`${chip} text-sky-300 hover:border-sky-500`}>{s.name} <span className="text-slate-500">:{s.port}</span> ↗</a>
                : <span key={s.port} className={`${chip} text-slate-300`}>{s.name} <span className="text-slate-500">:{s.port}</span></span>;
            })}
            {!v.services.length && <span className="text-xs text-slate-500">No services detected yet.</span>}
          </div>
        </li>
      ))}
    </ul>
  );
}
