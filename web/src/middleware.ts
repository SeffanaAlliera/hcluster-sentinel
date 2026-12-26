import { NextResponse, type NextRequest } from 'next/server';
import { cspHeaders } from '@/lib/csp';
import { updateSession } from '@/lib/supabase/middleware';

// Public paths: agent ingest (token-authenticated), cron (secret-authenticated), health, login.
const PUBLIC = [/^\/login/, /^\/api\/agent\//, /^\/api\/cron\//, /^\/api\/health$/];

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // Pages get a fresh CSP nonce on every request. It goes on the request (for Next.js) and the response.
  const csp = process.env.NODE_ENV === 'production' && !pathname.startsWith('/api/')
    ? cspHeaders(btoa(crypto.randomUUID()), process.env.CSP_ENFORCE === 'true')
    : null;
  for (const [k, v] of Object.entries(csp?.request ?? {})) request.headers.set(k, v);
  const withCsp = (res: NextResponse) => {
    for (const [k, v] of Object.entries(csp?.response ?? {})) res.headers.set(k, v);
    return res;
  };

  if (PUBLIC.some((re) => re.test(pathname))) return withCsp(NextResponse.next({ request }));
  const { response, user, misconfigured } = await updateSession(request);
  if (misconfigured) return new NextResponse('Server not configured', { status: 500 });
  if (!user) {
    if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    return NextResponse.redirect(url);
  }
  return withCsp(response);
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico|api/agent/).*)'] };
