'use client';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { NODE_SORTS, NODE_SORT_COOKIE, type NodeSort } from '@/lib/sort';

/** The choice is kept in a cookie so it survives reloads, auto-refresh and navigating back. */
export function NodeSortSelect({ current }: { current: NodeSort }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="flex items-center gap-2 text-xs text-slate-400">
      Sort by
      <select className="input !w-auto !py-1.5" value={current} disabled={pending}
        onChange={(e) => {
          document.cookie = `${NODE_SORT_COOKIE}=${e.target.value}; path=/; max-age=31536000; samesite=lax`;
          start(() => router.refresh());
        }}>
        {Object.entries(NODE_SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
  );
}
