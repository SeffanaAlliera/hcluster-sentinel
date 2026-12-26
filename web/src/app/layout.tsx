import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = { title: 'hCluster Sentinel', description: 'Homelab observability', robots: { index: false, follow: false } };

// A nonce-based CSP needs every page rendered per request, so Next.js can stamp the nonce on its scripts.
export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (<html lang="en" className="dark"><body className="min-h-screen">{children}</body></html>);
}
