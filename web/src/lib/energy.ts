// Pure helpers for the Power page. All figures are CPU power from RAPL, not wall power.
export type Points = [number, number][];
export interface EnergyRow { node_id: string; day: string; wh: number }

/**
 * Cluster total per time bucket. A node that misses a single bucket (report jitter) keeps its previous value,
 * so the total does not dip; after a longer gap it counts as nothing.
 */
export function totalSeries(series: Points[], bucketMs: number): Points {
  const times = [...new Set(series.flatMap((s) => s.map(([t]) => t)))].sort((a, b) => a - b);
  const total = new Map<number, number>(times.map((t) => [t, 0]));
  for (const s of series) {
    const byTime = new Map(s);
    for (const t of times) {
      const v = byTime.get(t) ?? byTime.get(t - bucketMs);
      if (v != null) total.set(t, total.get(t)! + v);
    }
  }
  return times.map((t) => [t, total.get(t)!]);
}

/** The `count` calendar days ending on `today` (YYYY-MM-DD), oldest first. */
export function lastDays(today: string, count: number): string[] {
  const end = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => new Date(end - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

export const sumWh = (rows: EnergyRow[], keep: (r: EnergyRow) => boolean) => rows.filter(keep).reduce((a, r) => a + r.wh, 0);
export const kwh = (wh: number) => `${(wh / 1000).toFixed(wh >= 10_000 ? 1 : 3)} kWh`;

/** A price per kWh typed by the user; null when missing or nonsense. */
export function parseRate(v: string | null | undefined): number | null {
  const n = Number(v);
  return v && Number.isFinite(n) && n > 0 && n < 10_000 ? n : null;
}
export const peso = (wh: number, rate: number) => `₱${((wh / 1000) * rate).toFixed(2)}`;
