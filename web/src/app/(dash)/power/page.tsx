import Link from 'next/link';
import { cookies } from 'next/headers';
import { requireAdminPage } from '@/lib/auth';
import { listNodes, powerData } from '@/lib/data';
import { kwh, lastDays, parseRate, peso, sumWh, totalSeries } from '@/lib/energy';
import { zoneParts } from '@/lib/format';
import { pick } from '@/lib/metrics';
import { sortNodes } from '@/lib/sort';
import { RANGES, parseRange } from '@/lib/validation';
import { DailyEnergyChart } from '@/components/DailyEnergyChart';
import { MetricChart } from '@/components/MetricChart';
import { RangeTabs } from '@/components/RangeTabs';
import { RateInput } from '@/components/RateInput';
import { StatCard } from '@/components/StatCard';

const COLORS = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#fb923c', '#22d3ee', '#a3e635'];
const FRESH_MS = 5 * 60_000;

export default async function PowerPage({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const { supabase } = await requireAdminPage();
  const range = parseRange((await searchParams).range);
  const nodes = sortNodes(await listNodes(supabase), 'name');
  const rate = parseRate((await cookies()).get('kwh_rate')?.value);
  const now = Date.now();
  const tz = nodes.find((n) => n.timezone)?.timezone;
  const dayIn = (zone?: string | null) => { const z = zoneParts(now, zone); return `${z.Y}-${z.M}-${z.D}`; };
  const today = dayIn(tz);
  const days = lastDays(today, 31);
  const { series, energy, missingTable } = await powerData(supabase, nodes.map((n) => n.id), range, days[0]!);

  const rows = nodes.map((n, i) => {
    const latest = n.latest.find((r) => r.name === 'cpu_power_watts');
    const live = n.enabled && (n.effective === 'online' || n.effective === 'degraded') && !!latest && now - Date.parse(latest.ts) < FRESH_MS;
    const mine = dayIn(n.timezone);
    return {
      node: n, color: COLORS[i % COLORS.length]!,
      watts: live ? pick(n.latest, 'cpu_power_watts') : undefined,
      today: sumWh(energy, (r) => r.node_id === n.id && r.day === mine),
      month: sumWh(energy, (r) => r.node_id === n.id && r.day.startsWith(mine.slice(0, 7))),
    };
  });
  const reporting = rows.filter((r) => r.watts != null);
  const total = (k: 'today' | 'month') => rows.reduce((a, r) => a + r[k], 0);
  const watts = reporting.reduce((a, r) => a + r.watts!, 0);

  const withData = rows.filter((r) => series[r.node.id]?.length);
  const lines = [
    ...withData.map((r, i) => ({ key: `k${i}`, label: r.node.display_name, color: r.color, pts: series[r.node.id]! })),
    ...(withData.length > 1 ? [{ key: 'total', label: 'Total', color: '#e2e8f0', pts: totalSeries(withData.map((r) => series[r.node.id]!), RANGES[range].bucket * 1000) }] : []),
  ];
  const points = new Map<number, Record<string, number | null> & { t: number }>();
  for (const l of lines) for (const [t, v] of l.pts) { const p = points.get(t) ?? { t }; p[l.key] = v; points.set(t, p as Record<string, number | null> & { t: number }); }

  const dailyNodes = rows.filter((r) => energy.some((e) => e.node_id === r.node.id));
  const daily = lastDays(today, 30).map((day) => Object.fromEntries([['day', day], ...dailyNodes.map((r, i) => [`n${i}`, sumWh(energy, (e) => e.node_id === r.node.id && e.day === day) / 1000])]) as Record<string, number | string> & { day: string });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-white">Power</h1>
          <p className="mt-1 text-xs text-slate-500">CPU power only (RAPL: processor package, plus RAM where reported). Actual draw from the wall is higher: drives, board, network and power adapter are not included.</p>
        </div>
        <RateInput current={rate} />
      </div>

      {missingTable && <p role="alert" className="card p-3 text-sm text-amber-300">Daily and monthly totals need the database migration <span className="font-mono">20260101000009_power.sql</span>.</p>}

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label={`Now · ${reporting.length} of ${nodes.length} nodes`} value={reporting.length ? `${watts.toFixed(1)} W` : '—'} />
        <StatCard label="Today" value={kwh(total('today'))} />
        <StatCard label="This month so far" value={kwh(total('month'))} />
        <StatCard label="Cost this month" value={rate ? peso(total('month'), rate) : 'set rate'} />
      </section>

      <section className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500"><tr>{['Node', 'Now', 'Today', 'This month', 'Share', ...(rate ? ['Cost'] : [])].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.node.id} className="border-t border-ink-700 text-slate-200">
                <td className="px-4 py-2"><Link href={`/nodes/${r.node.id}`} className="hover:text-sky-300">{r.node.display_name}</Link></td>
                <td className="px-4 py-2 font-mono">{r.watts != null ? `${r.watts.toFixed(1)} W` : <span className="text-slate-500">no data</span>}</td>
                <td className="px-4 py-2 font-mono">{kwh(r.today)}</td>
                <td className="px-4 py-2 font-mono">{kwh(r.month)}</td>
                <td className="px-4 py-2 font-mono">{total('month') ? `${((r.month / total('month')) * 100).toFixed(0)}%` : '—'}</td>
                {rate && <td className="px-4 py-2 font-mono">{peso(r.month, rate)}</td>}
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="px-4 py-6 text-center text-slate-500">No nodes yet.</td></tr>}
          </tbody>
        </table>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-semibold uppercase tracking-wide text-slate-400">History</h2><RangeTabs base="/power" current={range} /></div>
        <MetricChart title="CPU power" unit="watts" spanMs={RANGES[range].seconds * 1000} tz={tz} data={[...points.values()].sort((a, b) => a.t - b.t)} series={lines.map(({ key, label, color }) => ({ key, label, color }))} />
        {dailyNodes.length > 0 && <DailyEnergyChart data={daily} series={dailyNodes.map((r, i) => ({ key: `n${i}`, label: r.node.display_name, color: r.color }))} />}
      </section>
    </div>
  );
}
