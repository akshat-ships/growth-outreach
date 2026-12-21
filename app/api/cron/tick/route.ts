import { NextResponse } from 'next/server';
import { cronOk, needsSetup } from '@/lib/auth';
import { drain, housekeeping } from '@/lib/orchestrator';
export const maxDuration = 300;
/** Point any scheduler here every few minutes to read replies while nobody has the dashboard open. */
export async function GET(req: Request) {
  if (needsSetup() || !cronOk(req.headers.get('authorization'))) return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
  await housekeeping();
  const done = await drain(240_000); // finish inside the request: on Vercel, work after the response may be cut short
  return NextResponse.json({ ok: true, done });
}
