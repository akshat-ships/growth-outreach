/** Idempotent schema. Constraints here enforce the rules the spec says must never be left to an agent. */
export const SCHEMA = /* sql */ `
create table if not exists meta (key text primary key, value jsonb not null);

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
  signal text not null check (signal in ('security','compliance','enterprise','hiring')),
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
  created_at timestamptz not null default now()
);
create unique index if not exists contacts_unique on contacts(company_id, lower(name));
create unique index if not exists contacts_one_selected on contacts(company_id) where selected;

create table if not exists messages (
  id serial primary key,
  company_id int not null references companies(id),
  contact_id int references contacts(id),
  direction text not null check (direction in ('out','in')),
  kind text not null check (kind in ('intro','follow_up','reply','slots','incoming')),
  subject text not null default '', body text not null,
  ai_subject text, ai_body text,
  status text not null check (status in ('draft','approved','sending','sent','send_unknown','failed','discarded','received')),
  approved_hash text, approved_at timestamptz,
  facts jsonb, analysis jsonb,
  dedupe text unique,
  provider_id text unique, thread_id text, rfc_id text,
  simulated boolean not null default false,
  at timestamptz not null default now(),
  -- an outgoing message can only leave draft with an approval recorded against its exact text
  constraint approval_required check (direction = 'in' or status in ('draft','discarded') or approved_hash is not null)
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
  event_id text, event_link text, simulated boolean not null default false,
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

create table if not exists preferences (
  id serial primary key,
  key text not null unique,
  category text not null, rule text not null,
  state text not null check (state in ('watching','active','off')),
  origin text not null check (origin in ('brief','learned','manual')),
  value jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
create table if not exists edits (
  id serial primary key,
  message_id int not null unique references messages(id),
  company_id int not null references companies(id),
  before text not null, after text not null,
  changed real not null,
  observations jsonb not null default '[]',
  at timestamptz not null default now()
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
`;
