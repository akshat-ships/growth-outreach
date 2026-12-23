/** Idempotent schema. Constraints here enforce the rules the spec says must never be left to an agent. */
export const VERSION = 2;
export const SCHEMA = /* sql */ `
create extension if not exists vector;

create table if not exists runs (
  id serial primary key,
  trigger text not null check (trigger in ('schedule','manual','websites')),
  day date not null,
  created_at timestamptz not null default now(),
  stats jsonb not null default '{}'
);
create unique index if not exists runs_one_schedule_per_day on runs(day) where trigger = 'schedule';

create table if not exists companies (
  id serial primary key,
  name text not null,
  domain text not null unique,
  website text not null,
  description text, category text, stage text,
  stage_verified boolean not null default false,
  status text not null default 'discovered',
  status_reason text,
  suppressed boolean not null default false,
  snooze_until timestamptz,
  stage1 jsonb, stage2 jsonb,
  facts jsonb not null default '{}',
  fetches int not null default 0,
  run_id int references runs(id),
  researched_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists company_sources (
  id serial primary key,
  company_id int not null references companies(id),
  source text not null, title text, url text not null, snippet text, published_at timestamptz,
  unique (company_id, url)
);

create table if not exists candidates (
  id serial primary key,
  run_id int not null references runs(id),
  name text not null, domain text, stage text, category text,
  outcome text not null check (outcome in ('shortlisted','rejected','hold','known','over_limit')),
  reason text not null,
  sources jsonb not null default '[]'
);

create table if not exists evidence (
  id serial primary key,
  company_id int not null references companies(id),
  signal text not null check (signal in ('enterprise_pressure','compliance_intent','growth','cert_gap','security_buyers','cloud_native')),
  claim text not null, quote text not null default '',
  why text not null default '',
  job_title text,
  source text not null, url text,
  basis text not null check (basis in ('page','snippet','inferred','manual')),
  strength int not null check (strength between 1 and 3),
  dedupe text not null,
  created_at timestamptz not null default now(),
  unique (company_id, dedupe)
);

create table if not exists source_checks (
  company_id int not null references companies(id),
  source text not null,
  state text not null check (state in ('found','nothing_found','blocked','not_connected','error')),
  detail text not null default '', url text,
  checked_at timestamptz not null default now(),
  primary key (company_id, source)
);

create table if not exists contacts (
  id serial primary key,
  company_id int not null references companies(id),
  name text not null, title text not null,
  rank int, role text, rationale text not null default '',
  source text not null, source_url text,
  selected boolean not null default false,
  email text, email_status text, email_score int, email_source text,
  research jsonb,
  created_at timestamptz not null default now()
);
create unique index if not exists contacts_unique on contacts(company_id, lower(name));
create unique index if not exists contacts_one_selected on contacts(company_id) where selected;

create table if not exists messages (
  id serial primary key,
  company_id int not null references companies(id),
  contact_id int references contacts(id),
  direction text not null check (direction in ('out','in')),
  kind text not null check (kind in ('intro','follow_up','reply','slots','confirm','incoming')),
  subject text not null default '', body text not null,
  ai_subject text, ai_body text,
  status text not null check (status in ('draft','approved','sending','sent','send_unknown','failed','discarded','rejected','received')),
  approved_hash text, approved_at timestamptz,
  approved_by text check (approved_by in ('person','agent')),
  sent_to text,
  facts jsonb, analysis jsonb,
  dedupe text unique,
  provider_id text unique, thread_id text, rfc_id text,
  simulated boolean not null default false,
  at timestamptz not null default now(),
  -- an outgoing message can only leave draft with an approval recorded against its exact text
  constraint approval_required check (direction = 'in' or status in ('draft','discarded','rejected') or approved_hash is not null),
  -- the agent may answer replies and follow up, but every first email needs a person's approval
  constraint person_approves_intro check (kind <> 'intro' or status in ('draft','discarded','rejected') or approved_by = 'person')
);

create table if not exists reviews (
  id serial primary key,
  company_id int references companies(id),
  message_id int references messages(id),
  kind text not null,
  title text not null, detail text not null default '',
  payload jsonb not null default '{}',
  resolved_at timestamptz, resolution text,
  created_at timestamptz not null default now()
);
create unique index if not exists reviews_open on reviews(coalesce(company_id,0), kind) where resolved_at is null;

create table if not exists meetings (
  id serial primary key,
  company_id int not null references companies(id),
  contact_id int references contacts(id),
  status text not null check (status in ('proposing','agreed','booked','cancelled')),
  offered jsonb not null default '[]',
  start_at timestamptz, end_at timestamptz, block_until timestamptz,
  event_id text, event_link text, meet_link text, simulated boolean not null default false,
  created_at timestamptz not null default now(),
  constraint thirty_minutes check (start_at is null or end_at = start_at + interval '30 minutes'),
  constraint gap_after check (start_at is null or block_until > end_at),
  constraint weekdays_only check (start_at is null or extract(isodow from start_at at time zone 'Asia/Kolkata') < 6),
  constraint ist_hours check (start_at is null or (
    (start_at at time zone 'Asia/Kolkata')::time >= '10:00' and (start_at at time zone 'Asia/Kolkata')::time <= '17:30')),
  constraint needs_time check (status not in ('agreed','booked') or start_at is not null),
  constraint never_back_to_back exclude using gist (tstzrange(start_at, block_until) with &&) where (status in ('agreed','booked'))
);
create unique index if not exists meetings_one_active on meetings(company_id) where status <> 'cancelled';

create table if not exists activity (
  id serial primary key,
  company_id int references companies(id), run_id int references runs(id),
  agent text not null, text text not null,
  by text not null default 'agent' check (by in ('agent','person')),
  from_status text, to_status text,
  at timestamptz not null default now()
);
create index if not exists activity_company on activity(company_id, at);

create table if not exists crm_log (
  id serial primary key,
  company_id int not null references companies(id),
  kind text not null, summary text not null,
  dedupe text not null unique,
  state text not null check (state in ('synced','simulated','failed')),
  external_id text, error text,
  at timestamptz not null default now()
);

-- Fixed rules: things that must hold every time. Never learned from past drafts.
create table if not exists rules (
  id serial primary key,
  kind text not null check (kind in ('instruction','avoid')),
  text text not null,
  on_ boolean not null default true,
  origin text not null check (origin in ('brief','manual')),
  created_at timestamptz not null default now(),
  unique (kind, text)
);

-- Session 3: one usable correction = what the system wrote, what the person sent, and the situation it applies to.
create table if not exists corrections (
  id serial primary key,
  message_id int not null unique references messages(id),
  company_id int not null references companies(id),
  segment text not null,
  stage text, industry text, signals text[] not null default '{}', trigger_ text,
  situation text not null,
  before text not null, after text,
  outcome text not null check (outcome in ('approved','edited','rejected')),
  score real not null check (score between 0 and 100),
  changes jsonb not null default '[]',
  why text not null default '',
  reply text check (reply in ('positive','negative')),
  embedding vector(1536),
  tsv tsvector generated always as (to_tsvector('english', situation || ' ' || why)) stored,
  at timestamptz not null default now()
);
create index if not exists corrections_tsv on corrections using gin (tsv);
create index if not exists corrections_segment on corrections (segment, at);

-- What went wrong, kept so it can be seen and learned from.
create table if not exists mistakes (
  id serial primary key,
  company_id int references companies(id),
  kind text not null check (kind in ('rejected_draft','wrong_contact','bounce','bad_reply','escalation','guardrail','qualification_override','failed_step')),
  summary text not null, detail text not null default '',
  learned text,
  payload jsonb not null default '{}',
  at timestamptz not null default now()
);
create index if not exists mistakes_at on mistakes (at desc);

-- Session 4: the state object the agent carries between replies. Fields are fixed before any conversation.
create table if not exists agent_state (
  company_id int primary key references companies(id),
  reply_status text not null default 'no_reply' check (reply_status in ('no_reply','interested','maybe','not_interested','out_of_office','unclear')),
  calendar_checked boolean not null default false,
  times_proposed jsonb not null default '[]',
  times_rejected jsonb not null default '[]',
  reply_round int not null default 0,
  meeting_status text not null default 'unscheduled' check (meeting_status in ('unscheduled','pending_confirmation','confirmed')),
  crm_logged boolean not null default false,
  follow_ups int not null default 0,
  agent_emails int not null default 0,
  last_action text,
  escalated text,
  updated_at timestamptz not null default now()
);

create table if not exists tasks (
  id serial primary key,
  run_id int references runs(id), company_id int references companies(id),
  type text not null, payload jsonb not null default '{}', key text not null,
  status text not null default 'queued' check (status in ('queued','running','done','blocked','failed')),
  attempts int not null default 0,
  run_after timestamptz not null default now(),
  locked_at timestamptz, finished_at timestamptz,
  error text, result text,
  created_at timestamptz not null default now()
);
create unique index if not exists tasks_one_queued on tasks(key) where status = 'queued';
create index if not exists tasks_ready on tasks(status, run_after);

-- One row per underlying problem, however many steps or companies it hits.
create table if not exists incidents (
  id serial primary key,
  fingerprint text not null unique,
  kind text not null check (kind in ('connection','limit','outage','data','unexpected')),
  service text, steps text[] not null default '{}',
  title text not null, message text not null,
  status text not null default 'open' check (status in ('open','resolved')),
  count int not null default 1,
  opens int not null default 1,
  first_at timestamptz not null default now(),
  opened_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  hold_until timestamptz, holds int not null default 0,
  touched_at timestamptz,
  resolved_at timestamptz, resolution text check (resolution in ('itself','you','quiet')),
  fix_note text
);
-- Every time it happened, and what the engine did about it.
create table if not exists incident_events (
  id serial primary key,
  incident_id int not null references incidents(id) on delete cascade,
  company_id int references companies(id) on delete set null, task_id int,
  step text not null, message text not null default '',
  outcome text not null check (outcome in ('retrying','waiting','gave_up','skipped','handed','resolved_itself','resolved_you','resolved_quiet')),
  took_seconds int,
  at timestamptz not null default now()
);
create index if not exists incident_events_at on incident_events(at);
create index if not exists incident_events_incident on incident_events(incident_id, at);
alter table tasks add column if not exists incident_id int;
create index if not exists tasks_incident on tasks(incident_id) where incident_id is not null;

-- What each AI call used, so the cost of a booked call can be shown rather than claimed.
create table if not exists ai_usage (
  id serial primary key,
  step text not null, company_id int references companies(id) on delete set null,
  tokens_in int not null, tokens_out int not null,
  at timestamptz not null default now()
);
create index if not exists ai_usage_company on ai_usage(company_id);
-- Whether the website was matched against the news story, not only by name.
alter table companies add column if not exists site_checked boolean not null default false;
-- Articles discovery has already dealt with, so each run spends its time on new ones.
create table if not exists articles_read (key text primary key, at timestamptz not null default now());
-- Evals: realistic replies with the right answer known, run against the same reading and rules as live email.
create table if not exists eval_runs (
  id serial primary key, model text not null, total int not null, finished_at timestamptz, at timestamptz not null default now()
);
create table if not exists eval_results (
  run_id int not null references eval_runs(id) on delete cascade, case_id text not null,
  intent text not null, confidence real not null, act text not null, ok boolean not null, unsafe boolean not null,
  detail jsonb not null default '{}', primary key (run_id, case_id)
);
-- A test conversation can be started again without losing what its edits taught.
alter table corrections alter column message_id drop not null;
-- Whether a real reply was read and acted on correctly, as judged by a person.
create table if not exists reply_checks (message_id int primary key references messages(id) on delete cascade, ok boolean not null, at timestamptz not null default now());
-- Emails from the test inbox that belong to a cleared test, or that were set aside.
create table if not exists mail_seen (id text primary key);
-- The Growth Lead's own answers, given before seeing the engine's, to measure how often it is right.
create table if not exists checks (
  company_id int primary key references companies(id) on delete cascade,
  page_ok boolean,
  fit text check (fit in ('qualify','review','drop')),
  at timestamptz not null default now()
);
`;
