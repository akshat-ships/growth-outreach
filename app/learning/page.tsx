import { q } from '@/lib/db';
import { settings } from '@/lib/settings';
import { seenCounts } from '@/lib/agents/learning';
import { savePreference } from '../actions';
import { Submit } from '@/components/client';
import { CompanyLink, Head, When } from '@/components/ui';
const ORIGIN: Record<string, string> = { brief: 'Set from the start', learned: 'Learned from your edits', manual: 'Added by you' };
export default async function Learning() {
  const [prefs, edits, seen, s] = [await q(`select * from preferences order by array_position(array['active','watching','off'], state), id`), await q('select e.*, c.name from edits e join companies c on c.id=e.company_id order by e.id desc limit 30'), await seenCounts(), await settings()];
  return <><Head title="Writing style">What the app has learned about how you write. An edit becomes a rule once you make it for {s.learnAfter} different companies.</Head>
    <div className="cols"><section><h2>Preferences</h2>{prefs.map((p) => <form key={p.id} action={savePreference} className="item"><input type="hidden" name="id" value={p.id} />
      <div className="row" style={{ justifyContent: 'space-between' }}><h3>{p.category}</h3><span className={`status ${p.state === 'active' ? 'good' : 'off'}`}>{p.state === 'active' ? 'Applied' : p.state === 'watching' ? `Watching, seen for ${seen[p.key] ?? 1} of ${s.learnAfter}` : 'Off'}</span></div>
      <label style={{ margin: '4px 0 8px' }}><span className="small soft" style={{ fontWeight: 400 }}>{ORIGIN[p.origin]}{seen[p.key] ? `, seen in edits for ${seen[p.key]} ${seen[p.key] === 1 ? 'company' : 'companies'}` : ''}</span><input name="rule" defaultValue={p.rule} aria-label="Rule" /></label>
      {p.value.max_words && <label style={{ maxWidth: 150 }}>Most words<input name="max_words" type="number" min={4} max={300} defaultValue={p.value.max_words} /></label>}
      <div className="row"><Submit name="do" value="save">Save</Submit>{p.state === 'active' ? <Submit name="do" value="off" className="quiet">Stop applying</Submit> : <Submit name="do" value="on" className="quiet">Apply now</Submit>}{p.origin === 'manual' && <Submit name="do" value="delete" className="quiet">Delete</Submit>}</div></form>)}</section>
      <div><section><h2>Add a preference</h2><form action={savePreference}><label>Type<select name="type"><option value="rule">Instruction</option><option value="avoid">Phrase to avoid</option></select></label><label>Text<input name="rule" required maxLength={200} /></label><Submit name="do" value="add">Add preference</Submit></form></section>
        <section><h2>Your recent edits</h2>{edits.map((e) => <div className="item" key={e.id}><CompanyLink id={e.company_id} name={e.name} /> <When d={e.at} /><p>{e.changed > 0 ? `${Math.round(e.changed * 100)}% of words changed. ` : 'Approved without changes. '}{e.observations.map((o: any) => `${o.note}${o.scope === 'company' ? ' (kept to this company)' : ''}`).join('. ')}</p>{e.changed > 0 && <details><summary className="small">Compare</summary><div className="small"><strong>Written</strong><div className="mail">{e.before}</div><br /><strong>Approved</strong><div className="mail">{e.after}</div></div></details>}</div>)}{!edits.length && <p className="soft">Approve your first draft and what you changed shows up here.</p>}</section></div></div></>;
}
