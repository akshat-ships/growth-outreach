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

const FILE = '.env', WORKFLOW = '.github/workflows/scrape.yml';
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
  console.log('Growth Ops setup\nKeys are saved only in .env on this computer, unless you agree to copy some to GitHub at the end.');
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

  await item({ key: 'DATABASE_URL', title: '1. Database', how: ['Make a free Postgres database at https://neon.tech (or Supabase).', 'Copy its connection string. It starts with postgresql://'],
    check: async (v) => {
      if (!/^postgres(ql)?:\/\//.test(v)) throw new Error('it should start with postgresql://');
      if (/@(localhost|127\.0\.0\.1)/.test(v)) throw new Error('GitHub cannot reach a database on your computer');
      process.env.DATABASE_URL = v; process.env.APP_MODE = 'live';
      const { closeDb, one } = await import('../lib/db');
      try { await one('select 1'); } catch (e) { throw new Error((e as Error).message.replaceAll(v, 'the database')); } finally { await closeDb().catch(() => {}); }
      return 'Connected, tables ready.';
    } });

  if (!get('ANTHROPIC_API_KEY') && !get('OPENAI_API_KEY')) console.log('\nYou need one AI key. Claude is asked for first; skip it to use OpenAI.');
  const model = get('ANTHROPIC_MODEL') || 'claude-sonnet-5-5';
  const claude = !get('OPENAI_API_KEY') || get('ANTHROPIC_API_KEY') ? await item({ key: 'ANTHROPIC_API_KEY', title: '2. AI model: Claude', how: ['https://platform.claude.com > API keys'], optional: 'OpenAI is next.',
    check: async (v) => { await http(`https://api.anthropic.com/v1/models/${model}`, { 'x-api-key': v, 'anthropic-version': '2023-06-01' }); return `${model} is available.`; } }) : false;
  if (!claude) {
    let ids: string[] = [];
    if (await item({ key: 'OPENAI_API_KEY', title: '2. AI model: OpenAI', how: ['https://platform.openai.com/api-keys'],
      check: async (v) => { ids = (await http('https://api.openai.com/v1/models', { authorization: `Bearer ${v}` })).data.map((m: any) => m.id); return 'Key works.'; } }))
      await item({ key: 'OPENAI_MODEL', title: '   OpenAI model name', visible: true, how: ['Use one that supports structured outputs.'], check: async (v) => { if (!ids.includes(v)) throw new Error('your key cannot use that model'); return v; } });
  }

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
  if (!existsSync(WORKFLOW)) console.log(`  Missing ${WORKFLOW}. Scraping cannot start until that file is in place and pushed.`);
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

  const secrets = ['DATABASE_URL', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'SERPER_API_KEY', 'HUNTER_API_KEY'].filter(get), vars = ['ANTHROPIC_MODEL', 'OPENAI_MODEL'].filter(get);
  if (repo && secrets.length) {
    console.log('\n8. Keys for the GitHub job');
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

  const ready = !!get('DATABASE_URL') && !!(get('ANTHROPIC_API_KEY') || (get('OPENAI_API_KEY') && get('OPENAI_MODEL')));
  if (ready && get('APP_MODE') !== 'live' && await yes('\nThe essentials are ready. Switch the app to live mode?')) set('APP_MODE', 'live');
  if (!get('APP_MODE')) set('APP_MODE', 'demo');
  if (get('APP_MODE') !== 'live') console.log('\nThe app stays in demo mode, with fictional data. Run setup again to go live.');
  console.log(`\nWorking: ${done.map((d) => d.trim().replace(/^\d\. /, '')).join(', ') || 'nothing yet'}`);
  if (skipped.length) console.log(`Skipped: ${skipped.map((d) => d.trim().replace(/^\d\. /, '')).join(', ')}`);
  console.log(`\nNext: npm run dev, open ${get('APP_URL')}${get('GOOGLE_CLIENT_SECRET') ? ', then Settings > Connect Google' : ''}.`);
  rl.close(); process.exit(0);
}
main().catch((e) => { console.log(`\nSetup stopped: ${(e as Error).message}`); process.exit(1); });
