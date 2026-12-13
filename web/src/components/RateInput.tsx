'use client';
import { useRouter } from 'next/navigation';

/** Electricity price per kWh, remembered in a cookie so the server can show costs. */
export function RateInput({ current }: { current: number | null }) {
  const router = useRouter();
  return (
    <form className="flex items-center gap-2 text-xs text-slate-400" onSubmit={(e) => {
      e.preventDefault();
      const v = String(new FormData(e.currentTarget).get('rate') ?? '').trim();
      document.cookie = `kwh_rate=${encodeURIComponent(v)}; path=/; max-age=31536000; samesite=lax`;
      router.refresh();
    }}>
      <label htmlFor="rate">₱ per kWh</label>
      <input id="rate" name="rate" type="number" step="0.0001" min="0" defaultValue={current ?? ''} placeholder="from your bill" className="input !w-36 !py-1.5" />
      <button className="btn">Save</button>
    </form>
  );
}
