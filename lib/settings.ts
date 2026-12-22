import { getMeta, setMeta } from './db';

export type Settings = {
  senderName: string; senderTitle: string; optOut: string;
  /** Working days to wait before each follow-up. Its length is the number of follow-ups before escalating. */
  followUpDays: number[];
  oooDefaultDays: number;
  gapMinutes: number; leadHours: number; slotsToOffer: number;
  /** Scheduling rounds before a person takes over. */
  maxRounds: number;
  /** Emails the agent may send to one person in 7 days, apart from booking confirmations. */
  weeklyCap: number;
  /** Agent replies after a prospect's first reply before a person takes over, if no call is booked. */
  maxAgentEmails: number;
  shortlistSize: number;
  qualifyAt: number; reviewAt: number;
  /** Disagreement score: hide until this many drafts in a group, flag above this level. */
  minDrafts: number; flagAbove: number;
  /** Every outgoing email goes here instead of the prospect while this is set. */
  testInbox: string;
  /** The agent replies, follows up and books on its own. Off: nothing after the first email goes out. */
  autonomous: boolean;
  productFacts: string[];
  /** How certain a reading must be, in percent, before the agent acts on a yes or a no without you. */
  sureAt: number;
  /** On: product questions are answered from the approved facts. Off: they come to you with an answer drafted. */
  answerQuestions: boolean;
  /** What the AI provider charges, in rupees per million tokens. 0 until you enter it. */
  priceIn: number; priceOut: number;
};
export const DEFAULTS: Settings = {
  senderName: 'Growth Lead', senderTitle: 'Growth, Sprinto',
  optOut: "If this isn't relevant, say so and I won't write again.",
  followUpDays: [3, 7, 14], oooDefaultDays: 7,
  gapMinutes: 30, leadHours: 24, slotsToOffer: 3, maxRounds: 5, weeklyCap: 2, maxAgentEmails: 6,
  shortlistSize: 10, qualifyAt: 70, reviewAt: 40, minDrafts: 5, flagAbove: 40,
  testInbox: '', autonomous: true, priceIn: 0, priceOut: 0, sureAt: 85, answerQuestions: false,
  productFacts: [
    'Sprinto is compliance automation software for SaaS companies.',
    'Sprinto helps companies get certified and stay compliant with SOC 2, ISO 27001 and GDPR.',
  ],
};
export async function settings(): Promise<Settings> {
  return { ...DEFAULTS, ...((await getMeta<Partial<Settings>>('settings')) ?? {}) };
}
export const saveSettings = async (s: Partial<Settings>) => setMeta('settings', { ...(await settings()), ...s });
