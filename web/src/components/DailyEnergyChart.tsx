'use client';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

type Row = Record<string, number | string> & { day: string };

export function DailyEnergyChart({ data, series }: { data: Row[]; series: { key: string; label: string; color: string }[] }) {
  return (
    <div className="card p-4">
      <h3 className="mb-2 text-sm font-medium text-slate-200">Energy per day (kWh), last 30 days</h3>
      <div className="h-56" role="img" aria-label="Energy per day, stacked by node">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="#1c2840" vertical={false} />
            <XAxis dataKey="day" tickFormatter={(d: string) => d.slice(5)} tick={{ fill: '#8b9ab5', fontSize: 11 }} stroke="#2a3a58" minTickGap={16} />
            <YAxis width={48} tick={{ fill: '#8b9ab5', fontSize: 11 }} stroke="#2a3a58" />
            <Tooltip cursor={{ fill: '#1c2840' }} contentStyle={{ background: '#0b1220', border: '1px solid #2a3a58', borderRadius: 8, fontSize: 12 }} formatter={(v, name) => [`${Number(v).toFixed(3)} kWh`, name]} />
            {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.label} stackId="kwh" fill={s.color} isAnimationActive={false} />)}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400">{series.map((s) => (<span key={s.key} className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: s.color }} />{s.label}</span>))}</div>
    </div>
  );
}
