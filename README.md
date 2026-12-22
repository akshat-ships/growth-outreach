# Growth Engine

Sprinto's outbound engine. It finds companies that just raised money, checks them against the course rubrics, finds the right person, and writes a first email. After you approve that email, the agent handles everything else on its own (replies, follow-ups, objections, agreeing a time) until a 30-minute Google Meet call is on your calendar. You only see first emails and escalations.

```
Discovery ──> Research ──> Qualify ──> Contact ──> First email ──> YOU APPROVE
 (GitHub)     evidence map   Rubric 2     Rubric 3    from evidence       │
                                                      + past corrections  ▼
       Booked <── book() <── offer / check times <── agent reads reply ──┘
          │                                          │  maybe: answers from approved facts
          ▼                                          │  no: closes it, no reply: 3 follow-ups
       HubSpot (one record, never duplicated)        └─ anything unsafe: escalates to you
```

## Try it in two minutes

```bash
npm ci
npm run dev        # http://localhost:3000, demo mode with fictional companies
```

On Overview, press **Start discovery**. Approve a first email in **Review**, open the company and go to its **Conversation** tab, then use **Reply as the prospect** to watch the agent answer, offer times and book the call. Nothing leaves your computer in demo mode.


## Demo day

- **Live** shows everything on one screen: companies that fit, the draft to approve, counters, every email, how the agent read the last reply, its action log, meetings and the disagreement score. While it is open, replies are checked every few seconds.
- **Proof** counts the evidence: scraper accuracy and scoring alignment from your own answers, guardrails, the disagreement trend, and AI cost per booked call. Enter your AI provider's prices there to see rupees instead of tokens.
- **Evals** runs realistic, indirect replies through the same reading and rules as live email, and counts any wrong action the agent would take alone.
- **Test again**, on Live or on a company, clears one test conversation and writes a new first email, so you can repeat the flow without new companies. It only works while a test inbox is set.
- Set **Settings > Test inbox** to the address the judges use before approving any email.

## Go live

```bash
npm run setup
```

It asks for each key in turn, checks it with the service, and saves it to `.env` (mode 600). Keys are never stored anywhere else unless you allow setup to copy them into GitHub's encrypted secrets.

| Key | Used for | Where to get it |
|---|---|---|
| `DATABASE_URL` | Everything | Supabase > Connect > **Session pooler** string |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | Reading pages, scoring, writing, reading replies, choosing the agent's next step | DeepSeek or ISOQUANT dashboard. Any OpenAI-compatible API works. |
| `OPENAI_API_KEY` *(optional)* | Matching past corrections by meaning | platform.openai.com. Without it, matching is by wording. |
| `SERPER_API_KEY` | G2, job posts, Dealroom, contact research | serper.dev |
| `HUNTER_API_KEY` | Finding and verifying work emails | hunter.io |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Gmail (send and read replies) and Calendar (free/busy, booking, Meet links) | Google Cloud console, web client |
| `HUBSPOT_TOKEN` | The CRM record | HubSpot private app |
| `GH_REPO`, `GH_TOKEN` | Starting the scraper from the app | GitHub fine-grained token, Actions read and write |
| `APP_PASSWORD`, `APP_SECRET`, `CRON_SECRET` | Sign-in and the agent's wake-up call | Made by setup |

### Deploy

1. **Supabase**: create a project and copy the session pooler connection string. Tables are created on first start.
2. **Vercel**: import the repository. Add every line of `.env` as an environment variable, with `APP_MODE=live` and `APP_URL` set to your Vercel address.
3. **Google**: add `<APP_URL>/api/google/callback` as a redirect URI, then go to Settings in the app and choose **Connect**.
4. **GitHub**, under *Settings > Secrets and variables > Actions*:
   - Secrets: `DATABASE_URL`, `AI_API_KEY`, `OPENAI_API_KEY`, `SERPER_API_KEY`, `HUNTER_API_KEY`, `CRON_SECRET`
   - Variables: `AI_BASE_URL`, `AI_MODEL`, `APP_URL`

   `npm run setup` can set all of these for you if the `gh` tool is signed in.
5. While you test, set **Test inbox** in Settings. Every email then goes to you instead of prospects.

### The two workflows

- `scrape.yml` runs discovery and company research on weekdays at 8:00 AM IST, and whenever you press Start discovery. Reading websites runs here rather than on Vercel.
- `agent.yml` calls `/api/cron/tick` every 15 minutes. That call checks Gmail for replies, lets the agent act, and sends follow-ups that are due. It's needed because Vercel's free plan runs its own cron only once a day.

Actions minutes are free on public repositories. On a private repository, the 15-minute schedule uses roughly 2,900 of the free 2,000 minutes a month, so either change the schedule to every 30 minutes or expect a small bill. The repository contains no keys either way, but a private repository also hides the workflow logs.

## How it decides

**Rubric 1 (discovery)** keeps Series A to C B2B SaaS companies. More recent funding wins ties, up to 18 months back.

**Rubric 2 (qualification)** gives 100 points across six signals: enterprise pressure 25, compliance intent 25, growth 15, certification gap 15, security buyers 10, cloud native 10. A score of 70 or more qualifies, 40 to 69 comes to you, and under 40 is dropped. A company that is already certified, or not B2B, stops early. Evidence only counts with a quote that was found on the page. A quote read on the page counts fully, a search snippet counts less, and an inference counts least.

**The evidence map** reads the homepage first, then up to 4 more pages, each one only to answer a question that's still open (for example "Already certified?" leads to /security and /trust).

**Rubric 3 (contact)** climbs a fixed ladder:
1. Security or compliance lead
2. IT or infrastructure lead
3. CTO or VP Engineering
4. Founder or CEO

Below 50 people, it goes straight to the CTO or founder. If nobody is found, it asks you. It never uses LinkedIn.

## The agent

After the first email, the agent carries a state object for each company: reply status, calendar checked, times on offer, round, meeting status, CRM logged, and follow-ups sent. For each reply, the model picks one tool as JSON. The code checks that choice and runs it, for up to 8 steps.

| Reply | What happens |
|---|---|
| Interested | Offers 3 free times: weekdays, 10 AM to 6 PM IST, never back to back |
| Suggests a time | Checks the calendar. If free, it books and sends a Meet invite. If not, it offers the nearest free times |
| None of these work | Offers new times, up to 5 rounds |
| Maybe, or a question | Answers from the approved product facts only and asks for a call. A question the facts don't cover goes to you |
| Not interested, or stop | Closes politely, records the no, and never writes again |
| Out of office | Waits until they're back |
| No reply | Follow-ups after 3, 7 and 14 working days, then hands over to you |

**Times are buttons.** Emails that offer times show each one as a button. It opens that person's own booking page with the time already chosen, and one press books it, sends the Meet invite and updates HubSpot. The page also shows every other open time, in the visitor's time zone, and lets them move the call later. Opening a link never books anything, because mail scanners open links too. Links are signed for one person, last 30 days, and stop working if they opt out. They need `APP_URL` to be your https address and `APP_SECRET` to be set; otherwise the email lists the times as text. First emails stay plain text with no links, which helps them reach the inbox.

**Guardrails.** Every email the agent writes is checked before it's sent: no links, prices, discounts, percentages, guarantees or placeholders, under 180 words, and nothing from your avoid list. An email that fails is held for you instead. You can pause the agent in Settings, and it never retries a send after a failure, so nobody gets the same email twice.

**Escalations** (the only things that come to you): an unclear reply, a question outside the approved facts, a guardrail hold, too many rounds or agent emails, a bounce, or no contact found.

## The feedback loop

Every first email you approve, edit or reject is stored as a correction. Each correction records the situation (contact role, stage, industry, signals), what the engine wrote, what you sent, and why. The next draft for a similar company is shown the five closest corrections, found by combining word search with meaning search. Later, each correction is also marked with whether the email got a yes or a no.

**Learning** shows the disagreement score: how much you change drafts, from 0 to 100, by contact role and week. It also holds the corrections library and the fixed rules.

**Errors > Wrong calls** lists what the agents got wrong: rejected drafts, wrong contacts, bounces, negative replies, guardrail holds and rubric overrules. It also shows what the engine does with each kind.

## When something breaks

Errors are grouped by cause. If HubSpot refuses ten updates, that's one problem and one card, not ten.

| Kind | Example | What the engine does |
|---|---|---|
| Access | A refused key, an expired Google sign-in | Holds the work. One step tries again after 15 minutes, then 1 hour, then every 2 hours |
| Limit | No credit left, too many requests | Waits as long as the service asks, then carries on |
| Outage | A timeout or a server error | Tries 3 times, then holds the work and checks after 5, 15 and 60 minutes, then every 2 hours |
| Couldn't be done | A contact with no email | Stops and asks you, because repeating it would fail the same way |
| Unexpected | A fault in the app | Tries 3 times, then stops and tells you |

When a held step works, everything waiting behind it runs, and the card clears. Outages and limits only reach **Needs you** if they last over an hour. An email that Gmail may already have sent is never retried.

**Errors > System errors** shows open problems, what the engine is doing about each, how many fixed themselves, and how long they took. If you note what fixed a problem, the note is shown if it comes back. Keys and email addresses are removed before anything is logged. A banner appears if GitHub hasn't woken the agent for 3 hours.

## Develop

```bash
npm test           # 115 tests, using an in-memory database and mocked services
npx tsc --noEmit
npm run build
```

Stack: Next.js 16, TypeScript, Tailwind v4, shadcn/ui components, Postgres with pgvector (Supabase in production, PGlite locally).

Prospect data (company pages, names, emails and replies) is sent to the AI provider you configure.
