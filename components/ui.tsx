import Link from 'next/link';
import { PIPELINE, STATUS, type Status } from '@/lib/rules/status';
import { SIGNALS, type Signal } from '@/lib/rules/stage2';
import { ist, clock } from '@/lib/rules/slots';

export const BASIS = { page: 'Read on the source page', snippet: 'Seen in search results only', inferred: 'Inferred', manual: 'Added by you' } as const;
export type Basis = keyof typeof BASIS;
const MARK: Record<Basis, React.ReactNode> = {
  page: <path d="M4 12l5 6L20 5" />, snippet: <><circle cx="12" cy="12" r="8" /><path d="M12 4v16" /></>,
  inferred: <path d="M8 9a4 4 0 1 1 5 4c-1 .4-1 1-1 2M12 19v.5" />, manual: <path d="M5 19l1-5L16 4l4 4L10 18z" />,
};
export const Tick = ({ basis }: { basis: Basis }) => <span className={`tick ${basis}`} role="img" aria-label={BASIS[basis]} title={BASIS[basis]}><svg viewBox="0 0 24 24" aria-hidden>{MARK[basis]}</svg></span>;
export const Legend = () => <div className="legend">{(['page', 'snippet', 'manual'] as Basis[]).map((b) => <span key={b}><Tick basis={b} />{BASIS[b]}</span>)}</div>;

const tone = (s: Status) => s === 'pending_approval' ? 'you' : ['needs_review', 'contact_unavailable'].includes(s) ? 'stop' : ['meeting_booked', 'interested', 'meeting_scheduling'].includes(s) ? 'good' : ['not_a_fit', 'rejected', 'no_response'].includes(s) ? 'off' : '';
export const StatusText = ({ s }: { s: Status }) => <span className={`status ${tone(s)}`}>{STATUS[s]}</span>;

export const Pips = ({ n }: { n: number }) => <span className="pips" role="img" aria-label={`${n} of 3`}>{[1, 2, 3].map((i) => <i key={i} className={i <= n ? 'on' : ''} />)}</span>;
export const SIGNAL_NAME: Record<Signal, string> = { security: 'Security', compliance: 'Compliance', enterprise: 'Enterprise', hiring: 'Hiring' };
export const MiniSignals = ({ scores }: { scores?: Record<Signal, number> }) => scores ? <div className="mini">{SIGNALS.map((s) => [<span key={s}>{SIGNAL_NAME[s]}</span>, <Pips key={s + 'p'} n={scores[s]} />])}</div> : <span className="soft small">Not scored yet</span>;

const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const when = (d: Date | string) => { const l = ist(new Date(d)); return `${l.getUTCDate()} ${M[l.getUTCMonth()]}, ${clock(l)}`; };
export const When = ({ d }: { d: Date | string }) => <time className="soft small nowrap" dateTime={new Date(d).toISOString()}>{when(d)}</time>;

export const EMAIL_STATUS: Record<string, string> = { valid: 'Verified', accept_all: 'Server accepts all addresses, not confirmed', unknown: 'Not confirmed', entered: 'Entered by you', invalid: 'Bounced' };
export const Out = ({ href, children }: { href?: string | null; children: React.ReactNode }) => href && /^https?:\/\//i.test(href) ? <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> : <>{children}</>;
export const Head = ({ title, children, actions }: { title: React.ReactNode; children?: React.ReactNode; actions?: React.ReactNode }) => <header className="head"><div><h1>{title}</h1>{children && <p>{children}</p>}</div>{actions && <div className="row">{actions}</div>}</header>;
export const CompanyLink = ({ id, name }: { id: number; name: string }) => <strong><Link href={`/companies/${id}`}>{name}</Link></strong>;
export { PIPELINE, STATUS };
