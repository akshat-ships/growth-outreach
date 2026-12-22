import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, needsSetup, open, valid } from './lib/auth';

export function proxy(req: NextRequest) {
  if (needsSetup()) return new NextResponse('Set APP_PASSWORD and APP_SECRET before running Growth Ops live or on a server. See README.md.', { status: 503 });
  // Prospects open booking links without signing in. The page checks the signed link itself, and is shown without the dashboard around it.
  if (req.nextUrl.pathname.startsWith('/book/')) { const h = new Headers(req.headers); h.set('x-bare', '1'); const r = NextResponse.next({ request: { headers: h } }); r.headers.set('x-robots-tag', 'noindex, nofollow'); r.headers.set('referrer-policy', 'no-referrer'); r.headers.set('cache-control', 'no-store'); return r; }
  if (open() || valid(req.cookies.get(COOKIE)?.value)) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith('/api/')) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  return NextResponse.redirect(new URL('/login', req.url));
}
// The cron routes check their own secret.
export const config = { matcher: ['/((?!_next/static|_next/image|login|icon.svg|api/cron).*)'] };
