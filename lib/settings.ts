import { getMeta, setMeta } from './db';

export type Settings = {
  senderName: string; senderTitle: string; optOut: string;
  followUpDays: number[]; // days to wait before each follow-up; its length is the maximum number of attempts
  oooDefaultDays: number;
  gapMinutes: number; leadHours: number; slotsToOffer: number;
  shortlistSize: number; learnAfter: number;
  minScore: number;
  productFacts: string[];
};
export const DEFAULTS: Settings = {
  senderName: 'Growth Lead', senderTitle: 'Growth, Sprinto',
  optOut: "If this isn't relevant, say so and I won't write again.",
  followUpDays: [4, 7], oooDefaultDays: 7,
  gapMinutes: 30, leadHours: 24, slotsToOffer: 3,
  shortlistSize: 10, learnAfter: 3, minScore: 5,
  productFacts: ['Sprinto is compliance automation software that helps SaaS companies get certified and stay compliant with standards such as SOC 2, ISO 27001 and GDPR.'],
};
export async function settings(): Promise<Settings> {
  return { ...DEFAULTS, ...((await getMeta<Partial<Settings>>('settings')) ?? {}) };
}
export const saveSettings = async (s: Partial<Settings>) => setMeta('settings', { ...(await settings()), ...s });
