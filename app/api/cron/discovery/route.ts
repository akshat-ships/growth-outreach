import { after, NextResponse } from 'next/server';
import { cronOk, needsSetup } from '@/lib/auth';
import { scrapesOnGithub } from '@/lib/config';
import { drain, housekeeping, startRun } from '@/lib/orchestrator';
import { istDay } from '@/lib/rules/slots';
export const maxDuration = 300;
export async function GET(req: Request) {
  if (needsSetup() || !cronOk(req.headers.get('authorization'))) return NextResponse.json({ error: 'Not allowed' }, { status: 401 });
  const run = scrapesOnGithub() ? null : await startRun('schedule', istDay()); // GitHub Actions has its own schedule
  await housekeeping();
  after(() => drain());
  return NextResponse.json({ run });
}
