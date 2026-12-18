# Growth Ops

Ten agents that find, qualify and contact prospects for Sprinto, with the Growth Lead approving every email. Next.js, TypeScript and Postgres.

## Run it

Needs Node 20.9 or newer.

```bash
npm install
cp .env.example .env
npm run dev        # http://localhost:3000
```

It starts in **demo mode**: fictional companies, a simulated inbox, calendar and CRM, and built-in rules instead of an AI model. Press **Start discovery**, approve a draft, then open that company and use **Try a reply**. The database is created in `.data/`, so there is nothing else to install. Delete `.data/demo` to start over.

`npm test` runs the rules, the full demo flow, and live mode against stand-in servers.

## Go live

```bash
npm run setup
```

This asks for each key below, checks it, saves it to `.env` and can copy the ones GitHub needs. Run it again any time to add what you skipped. To do it by hand, set these in `.env` and restart. Use **Settings > Test accounts** before the first run.

| Setting | For | Where to get it |
|---|---|---|
| `APP_MODE=live`, `APP_PASSWORD`, `APP_SECRET` | Required. `APP_SECRET` encrypts the Google sign-in | `openssl rand -hex 32` |
| `ANTHROPIC_API_KEY`, or `OPENAI_API_KEY` and `OPENAI_MODEL` | Reading, writing, classifying | The provider's console |
| `SERPER_API_KEY` | Dealroom, G2, Indeed, Wellfound, people search | serper.dev |
| `HUNTER_API_KEY` | Contacts and emails | hunter.io/api-keys |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Gmail and Calendar | Google Cloud console, see below |
| `DATABASE_URL`, `GH_REPO`, `GH_TOKEN` | Scraping on GitHub Actions | See below |
| `HUBSPOT_TOKEN` | CRM | A HubSpot private app, see below |

A missing account blocks only the steps that need it. They wait, and **Try again** resumes them. Live mode never simulates anything.

**GitHub Actions.** Live scraping runs in `.github/workflows/scrape.yml`, weekdays at 8:00 AM IST, and whenever you press Start discovery, Research these or Research again. It collects and reads sources, then scores, finds contacts and writes drafts, so they are ready when you open the app. It never sends email, books calls or writes to the CRM.

1. Push this project to a **private** GitHub repository. The schedule only works from the default branch.
2. Create a hosted Postgres database. GitHub can't reach the built-in one on your computer. Put its address in `DATABASE_URL`, both in `.env` and on GitHub.
3. On GitHub, under *Settings > Secrets and variables > Actions*, add the secrets `DATABASE_URL`, `ANTHROPIC_API_KEY` (or `OPENAI_API_KEY`), `SERPER_API_KEY` and `HUNTER_API_KEY`. Add `ANTHROPIC_MODEL` or `OPENAI_MODEL` as *variables* if you use them.
4. Create a fine-grained token for this one repository with *Actions: Read and write*. Set it as `GH_TOKEN` in `.env`, with `GH_REPO=owner/name`.

Scheduled runs can start late when GitHub is busy. A backup at 8:23 covers a dropped run and does nothing otherwise. Runs use your GitHub Actions minutes. Set `SCRAPE_WITH=app` to scrape inside the app instead.

**Google.** Enable the Gmail and Calendar APIs, create an OAuth client of type *Web application*, and add the redirect URI `<APP_URL>/api/google/callback`. Then press **Connect Google** in Settings. While the consent screen is in *Testing*, Google expires the sign-in after about 7 days; an *Internal* Workspace app avoids that. Only threads this app started are read.

**HubSpot.** The private app needs read and write for companies and contacts, plus `crm.schemas.companies.write`. Press **Add fields to HubSpot** once. The brief doesn't say which CRM Sprinto uses. To use another, replace `lib/connectors/hubspot.ts`; the agent in `lib/agents/crm.ts` stays the same.

## Deploy to Vercel

Add the settings above plus `DATABASE_URL` (any hosted Postgres) and `CRON_SECRET`, and set `APP_URL` to the deployed address. Discovery is scheduled by GitHub Actions, not Vercel. `vercel.json` only adds a weekday check for replies and follow-ups.

Replies and follow-ups are checked while the dashboard is open. To check them around the clock, have any scheduler call `/api/cron/tick` every few minutes with the header `Authorization: Bearer <CRON_SECRET>`. When you run the app on your own computer, it does these checks itself as long as it is running.

## How it fits together

```
discovery -> research -> qualification -> contact -> draft -> [you approve] -> send
                                                                                |
      CRM <- booked call <- [time agreed] <- scheduling <- reply management <---+
                           learning studies every approved edit
```

| Agent | File |
|---|---|
| 1 Discovery | `lib/agents/discovery.ts` |
| 2 Company research | `lib/agents/research.ts` |
| 3 ICP qualification | `lib/agents/qualification.ts`, rubric in `lib/rules/stage2.ts` |
| 4 Contact discovery | `lib/agents/contact.ts`, role order in `lib/rules/poc.ts` |
| 5 Database and memory | `lib/agents/memory.ts`, `lib/schema.ts` |
| 6 Outreach | `lib/agents/outreach.ts` |
| 7 Reply management | `lib/agents/reply.ts` |
| 8 Scheduling | `lib/agents/scheduling.ts`, rules in `lib/rules/slots.ts` |
| 9 CRM operations | `lib/agents/crm.ts` |
| 10 Feedback and learning | `lib/agents/learning.ts` |
| Orchestrator | `lib/orchestrator.ts`: a queue in Postgres with retries and stop points |
| Scraping job | `scripts/scrape.ts`, run by `.github/workflows/scrape.yml` |

The model reads and writes. Ordinary code decides. Scores, contact order, statuses and calendar rules are plain functions with tests, and these are enforced where an agent can't get around them:

- **No email without approval.** The database rejects an outgoing message with no approval recorded, and the send step refuses text that differs from what was approved.
- **Evidence must be real.** A quote that isn't found word for word in the source is dropped.
- **Call rules.** 30 minutes, weekdays, 10 to 6 IST and never back-to-back are database constraints.
- **No double sends.** If Gmail doesn't confirm, the app asks you to check and does not retry.

## Choices the brief left open

- Follow-ups go out after 4 and then 7 working days, two at most, each with your approval.
- A company fits at 5 of 12, with at least one clear security or compliance signal and some enterprise or hiring evidence.
- Companies that already use Vanta, Drata or similar go to you, not straight to outreach.
- VP or Director of Compliance or Security counts as equivalent to Head of; CISO counts as Security Officer.
- An edit becomes a writing rule after you make it for three different companies.

All but the role mapping and competitor rule can be changed in Settings.

## Known limits

- Some sites block or limit GitHub's servers. Each run lists the sources it could not read, on the Discovery page and in the workflow log. The app does not try to get around a block.
- Dealroom, G2, Indeed and Wellfound are read through search results, not opened. That evidence is marked, and can't reach full strength. Paste anything better by hand on the company page.
- A reply sent as a new email, not in the thread, is not picked up.
- Public holidays are not known to the app. Block them on your calendar and they will not be offered.
- Cancelling a call here frees the slot but doesn't delete the Google event.
- If the server dies in the moment between creating a HubSpot note and recording it, that note can appear twice.
- Cold email and contact data are regulated (CAN-SPAM, GDPR, India's DPDP Act). Have someone qualified check your use, including whether a postal address is needed in the footer.
