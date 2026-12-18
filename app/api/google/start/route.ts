import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { keys } from '@/lib/config';
import { redirectUri, SCOPES } from '@/lib/connectors/google';
export async function GET() {
  if (!keys.googleId() || !keys.googleSecret()) return NextResponse.redirect(`${keys.appUrl()}/settings`);
  const state = randomBytes(24).toString('hex');
  const r = NextResponse.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: keys.googleId(), redirect_uri: redirectUri(), response_type: 'code', scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent', state }));
  r.cookies.set('g_state', state, { httpOnly: true, sameSite: 'lax', secure: keys.appUrl().startsWith('https'), maxAge: 600, path: '/api/google' });
  return r;
}
