import { createHmac, timingSafeEqual } from 'node:crypto';
import { isDemo, keys, onVercel } from './config';

export const COOKIE = 'gops';
const DAYS = 14;
const mac = (v: string) => createHmac('sha256', `${keys.secret()}|${keys.password()}`).update(v).digest('hex');
export const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

export const issue = () => { const exp = String(Date.now() + DAYS * 864e5); return { value: `${exp}.${mac(exp)}`, maxAge: DAYS * 86400 }; };
export const valid = (v?: string) => { const [exp, m] = (v ?? '').split('.'); return !!m && Number(exp) > Date.now() && same(m, mac(exp)); };

/** A deployed or live app holds real contacts and can send email, so it refuses to open without a password. */
export const needsSetup = () => (onVercel() || !isDemo()) && (!keys.password() || !keys.secret());
export const open = () => !keys.password() && !needsSetup();
export const cronOk = (h: string | null) => !!keys.cron() && same(h ?? '', `Bearer ${keys.cron()}`);
