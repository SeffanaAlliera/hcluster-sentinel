const isProd = process.env.NODE_ENV === 'production';

// Pages get their CSP from src/middleware.ts (it needs a per-request nonce). API responses never run anything.
const apiCsp = "default-src 'none'; frame-ancestors 'none'";

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    const common = [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
    ];
    const rules = [{ source: '/(.*)', headers: common }];
    if (isProd) rules.push({ source: '/api/:path*', headers: [{ key: 'Content-Security-Policy', value: apiCsp }] });
    return rules;
  },
};
export default nextConfig;
