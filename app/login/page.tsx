import { login } from '../actions';
import { Submit } from '@/components/app/client';
import { Card } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';

export const metadata = { title: 'Sign in' };
export default async function Login({ searchParams }: { searchParams: Promise<{ wrong?: string }> }) {
  const wrong = (await searchParams).wrong;
  return <main className="grid min-h-screen place-items-center bg-slate-900 p-5">
    <Card className="w-full max-w-sm p-6"><div className="mb-5 flex items-center gap-2.5"><span className="grid size-8 place-items-center rounded-md bg-primary text-sm font-extrabold text-white">G</span><div><h1 className="text-base font-bold">Growth Engine</h1><p className="text-xs text-muted-foreground">Sprinto outbound</p></div></div>
      <form action={login} className="grid gap-4"><Field label="Password"><Input type="password" name="password" autoFocus required autoComplete="current-password" aria-invalid={!!wrong} /></Field>
        {wrong && <p role="alert" className="text-[13px] text-destructive">That password is not right.</p>}<Submit className="w-full">Sign in</Submit></form></Card>
  </main>;
}
