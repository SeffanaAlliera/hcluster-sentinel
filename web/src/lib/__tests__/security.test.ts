import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { cspHeaders } from '@/lib/csp';

describe('CSP', () => {
  it('enforced policy has a nonce and no inline scripts', () => {
    const p = cspHeaders('abc', true).response['Content-Security-Policy'];
    expect(p).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(p.match(/script-src[^;]*/)![0]).not.toContain('unsafe');
    for (const d of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "form-action 'self'"]) expect(p).toContain(d);
  });
  it('default is report-only, with the old policy still enforced', () => {
    const h = cspHeaders('abc', false).response as Record<string, string>;
    expect(h['Content-Security-Policy']).toContain("script-src 'self' 'unsafe-inline'");
    expect(h['Content-Security-Policy-Report-Only']).toContain("'nonce-abc'");
  });
});

describe('admin guard', () => {
  // Middleware is not the authorisation boundary, so every page and API route has to check for itself.
  const app = path.resolve(__dirname, '../../app');
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  const own = ['api/agent/', 'api/cron/', 'api/health/'];   // token, secret, or deliberately public

  it('every dashboard API handler calls requireAdminApi', () => {
    for (const f of walk(path.join(app, 'api')).filter((f) => f.endsWith('route.ts') && !own.some((o) => f.includes(o)))) {
      const src = readFileSync(f, 'utf8');
      const handlers = src.match(/export (async function|const) (GET|POST|PATCH|PUT|DELETE)\b/g) ?? [];
      expect(handlers.length, f).toBeGreaterThan(0);
      expect((src.match(/await requireAdminApi\(req/g) ?? []).length, f).toBe(handlers.length);
    }
  });
  it('every dashboard page calls requireAdminPage', () => {
    for (const f of walk(path.join(app, '(dash)')).filter((f) => f.endsWith('page.tsx'))) expect(readFileSync(f, 'utf8'), f).toContain('await requireAdminPage()');
  });
});
