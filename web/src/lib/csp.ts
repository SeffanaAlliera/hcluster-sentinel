/** Content Security Policy for dashboard pages (production only; set in middleware.ts). */
const shared = [
  "default-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",                   // the browser only ever talks to this app (Supabase is server-side only)
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
];

/** The older policy. Still enforced until CSP_ENFORCE=true. */
const relaxed = [...shared, "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'"].join('; ');

/** Nonce-based policy. React sets style="" attributes (usage bars, chart legends), which cannot carry a nonce. */
const strict = (nonce: string) => [
  ...shared,
  `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
  "style-src 'self'",
  "style-src-attr 'unsafe-inline'",
].join('; ');

/**
 * request: headers Next.js reads to put the nonce on its own <script> tags.
 * response: headers the browser gets. Report-only by default: violations show in the console, nothing is blocked.
 */
export function cspHeaders(nonce: string, enforce: boolean) {
  const policy = strict(nonce);
  if (enforce) return { request: { 'content-security-policy': policy }, response: { 'Content-Security-Policy': policy } };
  return {
    request: { 'content-security-policy': policy },
    response: { 'Content-Security-Policy': relaxed, 'Content-Security-Policy-Report-Only': policy },
  };
}
