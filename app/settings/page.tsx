import { isDemo, keys, scrapesOnGithub } from '@/lib/config';
import { googleAccount } from '@/lib/connectors/google';
import { settings } from '@/lib/settings';
import { getMeta } from '@/lib/db';
import type { Result } from '@/lib/doctor';
import { checkAccounts, googleOff, hubspotFields, saveSettingsAction } from '../actions';
import { Submit } from '@/components/client';
import { Head, When } from '@/components/ui';
export default async function Settings() {
  const s = await settings(), g = await googleAccount(), ai = keys.anthropic() ? `Claude (${keys.anthropicModel()})` : keys.openai() && keys.openaiModel() ? `OpenAI (${keys.openaiModel()})` : null;
  const rows: [string, string, string | null, string, React.ReactNode?][] = [
    ...(isDemo() || scrapesOnGithub() ? [['GitHub Actions', 'Does the scraping, weekdays at 8:00 AM IST and when you ask', keys.ghRepo() && keys.ghToken() ? keys.ghRepo() : null, 'GH_REPO and GH_TOKEN'] as [string, string, string | null, string]] : []),
    ['AI model', 'Reads sources, writes drafts, understands replies', ai, 'ANTHROPIC_API_KEY, or OPENAI_API_KEY with OPENAI_MODEL'],
    ['Web search', 'Dealroom, G2, Indeed, Wellfound and finding people', keys.serper() && 'Serper', 'SERPER_API_KEY'],
    ['Hunter', 'Contacts and email addresses', keys.hunter() && 'Key added', 'HUNTER_API_KEY'],
    ['Google', 'Sends email, reads replies to it, books calls', g, 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET', keys.googleId() && keys.googleSecret() ? g ? <form action={googleOff}><Submit confirm="Disconnect Google?">Disconnect</Submit></form> : <a className="btn" href="/api/google/start">Connect Google</a> : null],
    ['HubSpot', 'Keeps the CRM up to date', keys.hubspot() && 'Token added', 'HUBSPOT_TOKEN', keys.hubspot() ? <form action={hubspotFields}><Submit>Add fields to HubSpot</Submit></form> : null]];
  const doc = await getMeta<{ at: string; results: Result[] }>('doctor');
  return <><Head title="Settings">{isDemo() ? 'Demo mode ignores these accounts. Set APP_MODE=live in your .env file to use them.' : 'A step whose account is missing waits here. It is never faked.'}</Head>
    <section><h2>Accounts</h2><div className="scroll"><table className="ledger"><thead><tr><th>Account</th><th>Used for</th><th>State</th><th></th></tr></thead><tbody>{rows.map(([n, use, on, how, act]) => <tr key={n}><td><strong>{n}</strong></td><td>{use}</td><td>{on ? <span className="status good">{on}</span> : <span className="small">Add {how} to .env and restart</span>}</td><td>{act}</td></tr>)}</tbody></table></div>
      <form action={checkAccounts} style={{ margin: '16px 0' }}><Submit>Test accounts</Submit> <span className="small soft">Makes one small real call to each service. Nothing is sent to anyone.</span></form>
      {doc && <><p className="small soft">Last tested <When d={doc.at} /></p><ul className="checks">{doc.results.map((r) => <li key={r.name} className={r.ok ? '' : 'no'}><span aria-hidden>{r.ok ? '✓' : '✗'}</span><span><strong>{r.name}</strong>: {r.note}</span></li>)}</ul></>}</section>
    <form action={saveSettingsAction} style={{ maxWidth: 760 }}>
      <section><h2>Sender</h2><div className="grid2"><label>Name<input name="senderName" defaultValue={s.senderName} /></label><label>Title<input name="senderTitle" defaultValue={s.senderTitle} /></label></div><label>Opt-out line<small>Added under the signature of intros and follow-ups</small><input name="optOut" defaultValue={s.optOut} /></label></section>
      <section><h2>What the app may say about Sprinto</h2><label>Approved product facts<small>One per line. Emails and answers use only these. Any question they don't cover comes to you.</small><textarea name="productFacts" rows={5} defaultValue={s.productFacts.join('\n')} /></label></section>
      <section><h2>Discovery and scoring</h2><div className="grid2"><label>Companies per run<input type="number" name="shortlistSize" min={1} max={50} defaultValue={s.shortlistSize} /></label><label>Score needed to fit<small>Out of 12. A clear security or compliance signal is always needed too</small><input type="number" name="minScore" min={3} max={12} defaultValue={s.minScore} /></label></div></section>
      <section><h2>Follow-ups</h2><div className="grid2"><label>Wait before each one<small>Working days, separated by commas. Two numbers means two follow-ups at most</small><input name="followUpDays" defaultValue={s.followUpDays.join(', ')} /></label><label>Out of office with no return date<small>Days to wait</small><input type="number" name="oooDefaultDays" min={1} max={30} defaultValue={s.oooDefaultDays} /></label></div></section>
      <section><h2>Calls</h2><p className="soft">30 minutes, weekdays, 10:00 AM to 6:00 PM IST. These are fixed.</p><div className="grid2"><label>Gap between calls<small>Minutes, at least 15</small><input type="number" name="gapMinutes" min={15} max={240} defaultValue={s.gapMinutes} /></label><label>Earliest notice<small>Hours from now</small><input type="number" name="leadHours" min={1} max={168} defaultValue={s.leadHours} /></label></div></section>
      <section><h2>Learning</h2><label style={{ maxWidth: 360 }}>Companies before an edit becomes a rule<input type="number" name="learnAfter" min={1} max={20} defaultValue={s.learnAfter} /></label></section>
      <Submit className="go">Save settings</Submit></form></>;
}
