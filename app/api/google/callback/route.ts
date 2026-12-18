import { NextResponse, type NextRequest } from 'next/server';
import { keys } from '@/lib/config';
import { finishGoogle } from '@/lib/connectors/google';
import { same } from '@/lib/auth';
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams, want = req.cookies.get('g_state')?.value ?? '';
  let msg = 'Google connected';
  try {
    if (!want || !same(want, p.get('state') ?? '')) throw new Error('That Google sign-in did not start here. Try again.');
    if (!p.get('code')) throw new Error('Google sign-in was cancelled.');
    await finishGoogle(p.get('code')!);
  } catch (e) { msg = `!${(e as Error).message.slice(0, 300)}`; }
  const r = NextResponse.redirect(`${keys.appUrl()}/settings`);
  r.cookies.set('flash', msg, { path: '/', maxAge: 30, sameSite: 'lax' });
  r.cookies.delete({ name: 'g_state', path: '/api/google' });
  return r;
}
