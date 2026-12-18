export type Mode = 'demo' | 'live';
const env = (k: string) => (process.env[k] ?? '').trim();

export const mode = (): Mode => (env('APP_MODE') === 'live' ? 'live' : 'demo');
export const isDemo = () => mode() === 'demo';
export const onVercel = () => !!process.env.VERCEL;

export const keys = {
  anthropic: () => env('ANTHROPIC_API_KEY'),
  anthropicModel: () => env('ANTHROPIC_MODEL') || 'claude-sonnet-5-5',
  openai: () => env('OPENAI_API_KEY'),
  openaiModel: () => env('OPENAI_MODEL'),
  serper: () => env('SERPER_API_KEY'),
  hunter: () => env('HUNTER_API_KEY'),
  googleId: () => env('GOOGLE_CLIENT_ID'),
  googleSecret: () => env('GOOGLE_CLIENT_SECRET'),
  ghRepo: () => env('GH_REPO'),
  ghToken: () => env('GH_TOKEN'),
  ghRef: () => env('GH_REF') || 'main',
  hubspot: () => env('HUBSPOT_TOKEN'),
  appUrl: () => (env('APP_URL') || 'http://localhost:3000').replace(/\/$/, ''),
  password: () => env('APP_PASSWORD'),
  secret: () => env('APP_SECRET'),
  cron: () => env('CRON_SECRET'),
};

/** Whether prompts go to a real model. Demo uses built-in rules unless DEMO_USE_AI=1. */
export const usesModel = () =>
  (!!keys.anthropic() || (!!keys.openai() && !!keys.openaiModel())) && (!isDemo() || env('DEMO_USE_AI') === '1');

/** Live scraping happens in GitHub Actions unless SCRAPE_WITH=app. Demo mode has nothing to scrape. */
export const scrapesOnGithub = () => !isDemo() && env('SCRAPE_WITH') !== 'app';
export const hasHostedDb = () => !!env('DATABASE_URL');

/** A step cannot run because an account is missing. Not retried, never simulated. */
export class NotConnected extends Error {
  constructor(public service: string, what: string) {
    super(`${service} is not connected, so ${what}. Add it in Settings.`);
    this.name = 'NotConnected';
  }
}
/** The step will fail the same way every time, so it goes to a person instead of being retried. */
export class Permanent extends Error {
  constructor(m: string) { super(m); this.name = 'Permanent'; }
}
