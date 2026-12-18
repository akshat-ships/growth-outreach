import { login } from '../actions';
import { Submit } from '@/components/client';
export default async function Login({ searchParams }: { searchParams: Promise<{ wrong?: string }> }) {
  return <form className="login" action={login}><h1 style={{ marginBottom: 20 }}>Growth Ops</h1>
    <label>Password<input type="password" name="password" autoFocus required autoComplete="current-password" /></label>
    {(await searchParams).wrong && <p className="red">That password is not right.</p>}<Submit className="go">Sign in</Submit></form>;
}
