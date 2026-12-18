import { after, NextResponse } from 'next/server';
import { drain, housekeeping, pending } from '@/lib/orchestrator';
export const maxDuration = 300;
export async function POST() {
  await housekeeping();
  const n = await pending();
  if (n.app) after(() => drain());
  return NextResponse.json({ pending: n.app, github: n.github });
}
