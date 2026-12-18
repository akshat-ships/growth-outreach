import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, needsSetup, open, valid } from './lib/auth';

export function proxy(req: NextRequest) {
  if (needsSetup()) return new NextResponse('Set APP_PASSWORD and APP_SECRET before running Growth Ops live or on a server. See README.md.', { status: 503 });
  if (open() || valid(req.cookies.get(COOKIE)?.value)) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith('/api/')) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  return NextResponse.redirect(new URL('/login', req.url));
}
// The cron routes check their own secret.
export const config = { matcher: ['/((?!_next/static|_next/image|login|icon.svg|api/cron).*)'] };
