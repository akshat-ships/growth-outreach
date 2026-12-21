/**
 * Guided setup. Run it with: npm run setup
 * Asks for one thing at a time, checks it with the service, and saves it to .env on this computer.
 * Run it again whenever you like: it keeps what works and asks only for what is missing.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

const FILE = '.env', WORKFLOW = '.github/workflows/scrape.yml', AGENT = '.github/workflows/agent.yml';
let mute = false;
const out = new Writable({ write(c, _e, cb) { if (!mute) process.stdout.write(c); cb(); } });
const rl = createInterface({ input: process.stdin, output: out, terminal: !!process.stdin.isTTY });
const lines: string[] = [], waiting: ((s: string | null) => void)[] = []; let closed = false;
rl.on('line', (l) => { const w = waiting.shift(); if (w) w(l); else lines.push(l); });
rl.on('close', () => { closed = true; waiting.splice(0).forEach((w) => w(null)); });
async function ask(text: string, hidden = false): Promise<string> {
  process.stdout.write(text); mute = hidden;
  const l = lines.length ? lines.shift()! : closed ? null : await new Promise<string | null>((r) => waiting.push(r));
  if (hidden) { mute = false; process.stdout.write('\n'); }
  if (l === null) { console.log('\nStopped. Everything saved so far is in .env. Run npm run setup to carry on.'); process.exit(1); }
  return l.trim().replace(/^(['"])(.*)\1$/, '$2');
}
const yes = async (t: string) => !/^n/i.test(await ask(`${t} [Y/n] `));

// Keep comments and unknown lines exactly as they are.
let text = existsSync(FILE) ? readFileSync(FILE, 'utf8') : readFileSync('.env.example', 'utf8');
const get = (k: string) => (text.match(new RegExp(`^${k}[ \\t]*=(.*)$`, 'm'))?.[1] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2').replace(/\\\$/g, '$');
function set(k: string, v: string) {
  const safe = v.replace(/\$/g, '\\$'); // Next.js would expand a bare $
  const line = `${k}=${/[\s#'"$`\\]/.test(v) ? `'${safe}'` : v}`, re = new RegExp(`^${k}[ \\t]*=.*$`, 'm');
  text = re.test(text) ? text.replace(re, () => line) : `${text.replace(/\n*$/, '\n')}${line}\n`;
  writeFileSync(FILE, text, { mode: 0o600 }); chmodSync(FILE, 0o600);
}

async function http(url: string, headers: Record<string, string>, init: RequestInit = {}): Promise<any> {
  const r = await fetch(url, { ...init, headers: { 'user-agent': 'growth-ops-setup', ...headers }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? `the key was refused (${r.status})` : r.status === 404 ? 'not found (404)' : `the service answered ${r.status}`);
  return r.json();
}
const gh = (path: string, token: string) => http(`https://api.github.com/repos/${path}`, { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' });

type Item = { key: string; title: string; how: string[]; check: (v: string) => Promise<string>; optional?: string; visible?: boolean };
const done: string[] = [], skipped: string[] = [];
async function item(i: Item): Promise<boolean> {
  console.log(`\n${i.title}`);
  const have = get(i.key);
  if (have) {
    try { console.log(`  OK, already set. ${await i.check(have)}`); done.push(i.title); return true; }
    catch (e) { console.log(`  The saved value did not work: ${(e as Error).message}`); }
  }
  i.how.forEach((h) => console.log(`  ${h}`));
  for (;;) {
    const v = await ask(`  Paste it here${i.visible ? '' : ' (it stays hidden)'}, or press Enter to skip: `, !i.visible);
    if (!v) { console.log(`  Skipped. ${i.optional ?? 'Live mode needs this, so come back to it.'}`); skipped.push(i.title); return false; }
    try { const note = await i.check(v); set(i.key, v); console.log(`  OK. ${note}`); done.push(i.title); return true; }
    catch (e) { console.log(`  That did not work: ${(e as Error).message}. Try again.`); }
  }
}

async function main() {
  console.log('Growth Engine setup\nKeys are saved only in .env on this computer, unless you agree to copy some to GitHub at the end.');
  if (Number(process.versions.node.split('.')[0]) < 20) throw new Error('Node 20.9 or newer is needed');

  if (!get('APP_SECRET')) set('APP_SECRET', randomBytes(32).toString('hex'));
  if (!get('CRON_SECRET')) set('CRON_SECRET', randomBytes(32).toString('hex'));
  if (!get('APP_URL')) set('APP_URL', 'http://localhost:3000');
  if (!get('APP_PASSWORD')) {
    console.log('\nPassword for opening the app');
    let p = '';
    while (!p) { p = await ask('  Choose one, at least 10 characters (hidden), or press Enter to have one made: ', true); if (p && p.length < 10) { console.log('  Too short.'); p = ''; } else if (p.includes("'")) { console.log("  Leave out the ' character."); p = ''; } else if (!p) { p = randomBytes(9).toString('base64url'); console.log(`  Your password is ${p}  (also in .env as APP_PASSWORD)`); } }
    set('APP_PASSWORD', p);
  }

  await item({ key: 'DATABASE_URL', title: '1. Database', how: ['Supabase > your project > Connect > Session pooler. Copy that connection string (it starts with postgresql:// and uses port 5432).', 'Put your database password in place of [YOUR-PASSWORD]. The session pooler works from Vercel and GitHub Actions.'],
    check: async (v) => {
      if (!/^postgres(ql)?:\/\//.test(v)) throw new Error('it should start with postgresql://');
      if (/@(localhost|127\.0\.0\.1)/.test(v)) throw new Error('GitHub cannot reach a database on your computer');
      process.env.DATABASE_URL = v; process.env.APP_MODE = 'live';
      const { closeDb, one } = await import('../lib/db');
      try { await one('select 1'); } catch (e) { throw new Error((e as Error).message.replaceAll(v, 'the database')); } finally { await closeDb().catch(() => {}); }
      return 'Connected, tables ready.';
    } });

  console.log('\n2. AI model (any OpenAI-compatible API: DeepSeek, ISOQUANT, OpenAI)');
  if (!get('AI_BASE_URL')) {
    const base = await ask('  API address, or press Enter for https://api.deepseek.com: ');
    set('AI_BASE_URL', (base || 'https://api.deepseek.com').replace(/\/$/, ''));
  }
  let ids: string[] = [];
  if (await item({ key: 'AI_API_KEY', title: '   AI key', how: [`The key for ${get('AI_BASE_URL')}. For ISOQUANT, use the address and key from your ISOQUANT dashboard.`],
    check: async (v) => { ids = ((await http(`${get('AI_BASE_URL')}/models`, { authorization: `Bearer ${v}` })).data ?? []).map((m: any) => m.id); return `Key works${ids.length ? `. Models: ${ids.slice(0, 8).join(', ')}` : ''}.`; } }))
    await item({ key: 'AI_MODEL', title: '   Model name', visible: true, how: [`Pick one from the list above${ids.length ? `, for example ${ids[0]}` : ''}. It must support JSON output.`],
      check: async (v) => { if (ids.length && !ids.includes(v)) throw new Error('your key cannot use that model'); return v; } });
  await item({ key: 'OPENAI_API_KEY', title: '   Optional: OpenAI key for meaning search', how: ['DeepSeek has no embeddings. An OpenAI key lets past corrections be matched by meaning, not only by wording. It costs a fraction of a cent per draft.'],
    optional: 'Corrections will be matched by wording.',
    check: async (v) => { await http('https://api.openai.com/v1/models', { authorization: `Bearer ${v}` }); return 'Key works.'; } });

  await item({ key: 'SERPER_API_KEY', title: '3. Web search: Serper', how: ['https://serper.dev > API key', 'Covers Dealroom, G2, Indeed, Wellfound and finding people. The check uses one search.'], optional: 'Those sources will be marked as not connected.',
    check: async (v) => { await http('https://google.serper.dev/search', { 'X-API-KEY': v, 'content-type': 'application/json' }, { method: 'POST', body: JSON.stringify({ q: 'Sprinto', num: 1 }) }); return 'Search works.'; } });
  await item({ key: 'HUNTER_API_KEY', title: '4. Contacts: Hunter', how: ['https://hunter.io/api-keys'], optional: 'Contacts cannot be found without it.',
    check: async (v) => { const a = await http('https://api.hunter.io/v2/account', { 'X-API-KEY': v }); return `Key works${a.data?.plan_name ? `, ${a.data.plan_name} plan` : ''}.`; } });

  console.log('\n5. GitHub Actions');
  let repo = get('GH_REPO');
  if (!repo) {
    try { repo = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim().match(/github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1] ?? ''; } catch { /* not linked yet */ }
    if (repo) { set('GH_REPO', repo); console.log(`  Repository: ${repo}`); } else console.log('  This folder is not linked to a GitHub repository yet. Push it, then run setup again.');
  }
  for (const w of [WORKFLOW, AGENT]) if (!existsSync(w)) console.log(`  Missing ${w}. Put it in place and push it.`);
  if (repo) await item({ key: 'GH_TOKEN', title: '   GitHub token', how: ['https://github.com/settings/personal-access-tokens/new', `Repository access: only ${repo}. Permissions: Actions, Read and write.`], optional: 'The 8:00 AM run still works, but the buttons in the app cannot start it.',
    check: async (v) => {
      const r = await gh(repo, v); await gh(`${repo}/actions/workflows`, v);
      if (!get('GH_REF')) set('GH_REF', r.default_branch);
      return `Can see ${repo}.${r.private ? '' : '\n  WARNING: this repository is public, so anyone can read the workflow logs. Make it private under Settings > General > Danger Zone.'}`;
    } });

  console.log('\n6. Google, for Gmail and Calendar');
  const g = !!get('GOOGLE_CLIENT_ID') || await item({ key: 'GOOGLE_CLIENT_ID', title: '   Client ID', visible: true, optional: 'Emails cannot be sent or calls booked yet. Everything before that works.', how: [
    'a. https://console.cloud.google.com > create a project > enable "Gmail API" and "Google Calendar API"',
    'b. Google Auth Platform > set up the consent screen > Audience: add yourself as a test user',
    'c. Clients > Create client > Web application', `d. Authorised redirect URI: ${get('APP_URL')}/api/google/callback`],
    check: async (v) => { if (!/\.apps\.googleusercontent\.com$/.test(v)) throw new Error('it should end with .apps.googleusercontent.com'); return 'Saved.'; } });
  if (g) await item({ key: 'GOOGLE_CLIENT_SECRET', title: '   Client secret', how: ['Shown next to the client ID.'], check: async (v) => { if (v.length < 12) throw new Error('that looks too short'); return 'Saved. It is tested when you press Connect Google in the app.'; } });

  await item({ key: 'HUBSPOT_TOKEN', title: '7. CRM: HubSpot', how: ['HubSpot > Settings > Integrations > Private apps > create one', 'Scopes: crm.objects.companies and crm.objects.contacts (read and write), crm.schemas.companies.write'], optional: 'CRM updates wait until it is added.',
    check: async (v) => { await http('https://api.hubapi.com/crm/v3/objects/companies?limit=1', { authorization: `Bearer ${v}` }); return 'Companies readable.'; } });

  console.log('\n8. Vercel');
  if (!/^https:\/\//.test(get('APP_URL'))) {
    const u = await ask('  Your Vercel address (https://...vercel.app), or press Enter if not deployed yet: ');
    if (/^https:\/\/[^\s]+$/.test(u)) { set('APP_URL', u.replace(/\/$/, '')); console.log(`  Saved. Add ${get('APP_URL')}/api/google/callback to the Google client's redirect URIs too.`); }
  }
  console.log('  In Vercel > Project > Settings > Environment Variables, add every line of .env except DEMO_DATABASE_URL, with APP_MODE=live.');

  const secrets = ['DATABASE_URL', 'AI_API_KEY', 'OPENAI_API_KEY', 'SERPER_API_KEY', 'HUNTER_API_KEY', 'CRON_SECRET'].filter(get), vars = ['AI_BASE_URL', 'AI_MODEL', ...(/^https:/.test(get('APP_URL')) ? ['APP_URL'] : [])].filter(get);
  if (repo && secrets.length) {
    console.log('\n9. Keys for the GitHub jobs (scraping, and waking the agent every 15 minutes)');
    // gh would otherwise pick up the app's limited token, which can't write secrets
    const env = { ...process.env }; delete env.GH_TOKEN; delete env.GITHUB_TOKEN; delete env.GH_REPO;
    const run = (a: string[], input?: string) => spawnSync('gh', a, { input, env, encoding: 'utf8' });
    const page = `https://github.com/${repo}/settings/secrets/actions`;
    if (run(['auth', 'status']).status !== 0) console.log(`  Either add these by hand at ${page}: ${secrets.join(', ')}\n  or let setup do it: install GitHub's tool (brew install gh), run "gh auth login", then npm run setup again.`);
    else if (await yes(`  Copy ${secrets.join(', ')} to the encrypted secrets of ${repo}?`)) {
      for (const k of secrets) { const r = run(['secret', 'set', k, '-R', repo], get(k)); console.log(r.status === 0 ? `  ${k} added` : `  ${k} failed: ${r.stderr.trim().slice(0, 160)}`); }
      for (const k of vars) { const r = run(['variable', 'set', k, '-R', repo, '--body', get(k)]); console.log(r.status === 0 ? `  ${k} added` : `  ${k} failed: ${r.stderr.trim().slice(0, 160)}`); }
    } else console.log(`  Not copied. You can add them at ${page}`);
  }

  const ready = !!get('DATABASE_URL') && !!get('AI_API_KEY') && !!get('AI_MODEL');
  if (ready && get('APP_MODE') !== 'live' && await yes('\nThe essentials are ready. Switch the app to live mode?')) set('APP_MODE', 'live');
  if (!get('APP_MODE')) set('APP_MODE', 'demo');
  if (get('APP_MODE') !== 'live') console.log('\nThe app stays in demo mode, with fictional data. Run setup again to go live.');
  console.log(`\nWorking: ${done.map((d) => d.trim().replace(/^\d\. /, '')).join(', ') || 'nothing yet'}`);
  if (skipped.length) console.log(`Skipped: ${skipped.map((d) => d.trim().replace(/^\d\. /, '')).join(', ')}`);
  console.log(`\nNext: npm run dev, open ${get('APP_URL')}${get('GOOGLE_CLIENT_SECRET') ? ', then Settings > Connect Google' : ''}.`);
  rl.close(); process.exit(0);
}
main().catch((e) => { console.log(`\nSetup stopped: ${(e as Error).message}`); process.exit(1); });
