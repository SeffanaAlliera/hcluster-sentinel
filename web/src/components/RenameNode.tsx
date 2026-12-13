'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export function RenameNode({ id, displayName, hostname }: { id: string; displayName: string; hostname: string }) {
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!edit) return <button type="button" className="btn !px-2 !py-0.5 text-xs" onClick={() => { setErr(null); setEdit(true); }}>Rename</button>;

  return (
    <form className="card flex w-full flex-wrap items-end gap-3 p-3" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      setBusy(true); setErr(null);
      const res = await fetch(`/api/nodes/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ display_name: f.get('display_name'), hostname: f.get('hostname') }) });
      const data = await res.json().catch(() => ({}));
      setBusy(false);
      if (!res.ok) { setErr(data.issues?.join('; ') ?? data.error ?? 'Request failed'); return; }
      setEdit(false); router.refresh();
    }}>
      <div><label className="label" htmlFor="rename-display">Display name</label><input id="rename-display" name="display_name" required maxLength={80} defaultValue={displayName} className="input w-56" /></div>
      <div><label className="label" htmlFor="rename-host">Hostname</label><input id="rename-host" name="hostname" required maxLength={253} pattern="[A-Za-z0-9._\-]+" title="Letters, digits, . _ - only" defaultValue={hostname} className="input w-56" /></div>
      <button className="btn btn-primary" disabled={busy}>Save</button>
      <button type="button" className="btn" disabled={busy} onClick={() => setEdit(false)}>Cancel</button>
      <p className="w-full text-xs text-slate-500">Changes the labels in this dashboard only. The machine itself is not renamed.</p>
      {err && <p role="alert" className="w-full text-sm text-rose-300">{err}</p>}
    </form>
  );
}
