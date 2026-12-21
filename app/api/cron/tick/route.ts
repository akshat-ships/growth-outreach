import { NextResponse } from 'next/server';
import { cronOk, needsSetup } from '@/lib/auth';
import { drain, housekeeping } from '@/lib/orchestrator';
export const maxDuration = 300;
/** Point any scheduler here every few minutes to read replies while nobody has the dashboard open. */
export async function GET(req: Request) {
  if (needsSetup() || !cronOk(req.headers.get('authorization'))) return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
  try {
    await housekeeping();
    const done = await drain(240_000); // finish inside the request: on Vercel, work after the response may be cut short
    return NextResponse.json({ ok: true, done });
  } catch (e) {
    // Only callers holding CRON_SECRET get here, so the reason is shown to them for debugging. Passwords are masked.
    const msg = String((e as Error)?.message ?? e).replace(/:\/\/[^@\s]+@/g, '://***@').slice(0, 500);
    console.error(e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
