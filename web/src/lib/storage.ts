// Pure helpers for the Storage tab.
import { drives, type LatestRow } from './metrics';
import type { DriveRow, StorageInfo } from './status';

export type DriveHealth = 'good' | 'warning' | 'failing' | 'unknown';

/** Verdict from SMART data, with the reasons behind anything that is not "good". */
export function driveHealth(d: DriveRow): { health: DriveHealth; reasons: string[] } {
  const failing: string[] = [];
  const warning: string[] = [];
  if (d.passed === false) failing.push('SMART self-assessment failed');
  if (d.critical_warning) failing.push('NVMe critical warning');
  if (d.spare_percent != null && d.spare_threshold_percent != null && d.spare_percent < d.spare_threshold_percent) failing.push('spare blocks below threshold');
  if (d.reallocated_sectors) warning.push(`${d.reallocated_sectors} reallocated sectors`);
  if (d.pending_sectors) warning.push(`${d.pending_sectors} pending sectors`);
  if (d.uncorrectable_sectors) warning.push(`${d.uncorrectable_sectors} uncorrectable sectors`);
  if (d.media_errors) warning.push(`${d.media_errors} media errors`);
  if ((d.wear_percent ?? 0) >= 90) warning.push(`${d.wear_percent}% of rated life used`);
  const limit = d.type === 'hdd' ? 55 : 70;
  if ((d.temperature_c ?? 0) >= limit) warning.push(`${d.temperature_c}°C is hot`);
  if (failing.length) return { health: 'failing', reasons: [...failing, ...warning] };
  if (warning.length) return { health: 'warning', reasons: warning };
  return { health: d.passed ? 'good' : 'unknown', reasons: [] };
}

export interface Volume { name: string; kind: 'filesystem' | 'thin pool'; total: number; used: number; available: number; percent: number }

// Proxmox virtual filesystems: they show up as mounts but are not disk space
const PSEUDO_MOUNTS = new Set(['/etc/pve', '/var/lib/lxcfs']);

/** Mounted filesystems (from metrics) plus LVM thin pools (from the storage report). */
export function volumes(latest: LatestRow[], storage: StorageInfo | null | undefined): Volume[] {
  const fs: Volume[] = drives(latest).flatMap((d) => {
    // a zero-size filesystem would make its percentage 0 / 0 = NaN and poison every total
    if (PSEUDO_MOUNTS.has(d.mount) || !d.total || d.total <= 0 || d.available == null) return [];
    // blocks reserved for root are neither available nor used, so "used" follows the reported percentage (like df)
    const p = d.percent ?? (100 * (d.total - d.available)) / d.total;
    const used = p >= 100 ? d.total - d.available : (d.available * p) / (100 - p);
    return [{ name: d.mount, kind: 'filesystem' as const, total: d.total, used, available: d.available, percent: p }];
  });
  const pools: Volume[] = (storage?.pools ?? []).map((p) => {
    const used = (p.total_bytes * p.used_percent) / 100;
    return { name: p.name, kind: 'thin pool', total: p.total_bytes, used, available: p.total_bytes - used, percent: p.used_percent };
  });
  return [...fs, ...pools];
}

export function sumVolumes(list: Volume[]) {
  const total = list.reduce((a, v) => a + v.total, 0);
  const used = list.reduce((a, v) => a + v.used, 0);
  const available = list.reduce((a, v) => a + v.available, 0);
  return { total, used, available, percent: used + available > 0 ? (100 * used) / (used + available) : null };
}
