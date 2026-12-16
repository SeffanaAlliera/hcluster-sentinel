import type { ServiceRow, VmServiceRow } from './status';

// health-check paths that are not the page a person wants to open
const HEALTH_PATHS = new Set(['/health', '/ping', '/-/healthy', '/api/health', '/api/server/ping', '/api/system/status', '/rest/noauth/health']);
const LOOPBACK = /^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1?\])$/i;

/** The web page behind a service check, or null when there is none (tcp/dns/process checks, or a node without a LAN IP). */
export function guiUrl(s: Pick<ServiceRow, 'check_type' | 'target'>, lanIp: string | null | undefined): string | null {
  if (s.check_type !== 'http' || !s.target) return null;
  let u: URL;
  try { u = new URL(s.target); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (LOOPBACK.test(u.hostname)) {                 // the agent checks itself on loopback: swap in the node's address
    if (!lanIp) return null;
    u.hostname = lanIp;
  }
  u.username = ''; u.password = ''; u.hash = '';
  if (HEALTH_PATHS.has(u.pathname)) { u.pathname = '/'; u.search = ''; }
  return u.toString();
}

export function vmGuiUrl(s: VmServiceRow, ip: string | undefined): string | null {
  return s.web && ip ? new URL(s.path, `${s.web}://${ip}:${s.port}`).toString() : null;
}
