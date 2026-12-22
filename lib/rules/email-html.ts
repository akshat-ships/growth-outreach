/**
 * Turns an approved email into what the prospect sees: the same words, with each offered time as a button.
 * The words come only from the approved text, so nothing appears that wasn't approved except the links.
 * Written for mail apps: tables, inline styles, no images, no scripts, and a plain-text version alongside.
 */
import { clock, fmtSlot, ist } from './slots';

export type Composed = { text: string; html: string | null };
export type EmailLinks = { slots: { start: string; url: string }[]; all: string; meeting: { start: string; meet: string | null } | null };

const D = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const dayOf = (d: Date) => { const l = ist(d); return `${D[l.getUTCDay()]} ${l.getUTCDate()} ${M[l.getUTCMonth()]}`; };
const timeOf = (d: Date) => `${clock(ist(d))} IST`;
const line = (start: string) => `- ${fmtSlot(start)}`;
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const slotRow = (s: { start: string; url: string }) => {
  const d = new Date(s.start);
  return `<tr><td style="padding:0 0 8px"><a href="${esc(s.url)}" target="_blank" style="display:block;border:1px solid #bfd0f7;border-radius:8px;padding:12px 16px;text-decoration:none;color:#1e3a8a;${FONT};font-size:15px;line-height:20px">`
    + `<strong style="font-weight:600">${dayOf(d)}, ${timeOf(d)}</strong><br><span style="color:#5b6472;font-size:13px">${clock(d)} UTC &nbsp;&middot;&nbsp; 30 minutes</span></a></td></tr>`;
};
const table = (rows: string) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:380px;margin:4px 0 16px">${rows}</table>`;
const para = (t: string) => `<p style="margin:0 0 16px">${esc(t).replace(/\n/g, '<br>')}</p>`;
const link = (url: string, label: string) => `<a href="${esc(url)}" target="_blank" style="color:#1d4ed8">${label}</a>`;

export function composeEmail(body: string, o: EmailLinks): Composed {
  const at = body.search(/\n\n--\n/), main = at < 0 ? body : body.slice(0, at), foot = at < 0 ? '' : body.slice(at + 5);
  // Only times still written in the text get a button, so an edited email never offers a removed time.
  const offered = o.slots.filter((s) => main.includes(line(s.start)));
  const text: string[] = [], html: string[] = [];
  for (const block of main.split(/\n{2,}/)) {
    const here = offered.filter((s) => block.includes(line(s.start)));
    if (!here.length) { text.push(block); html.push(para(block)); continue; }
    text.push(block.split('\n').map((l) => { const s = here.find((x) => l === line(x.start)); return s ? `${l}\n  Book it: ${s.url}` : l; }).join('\n'), `More times: ${o.all}`);
    const rest = block.split('\n').filter((l) => !here.some((s) => l === line(s.start))).join('\n');
    html.push((rest ? para(rest) : '') + table(here.map(slotRow).join('')) + `<p style="margin:0 0 16px">${link(o.all, 'See more times')}</p>`);
  }
  if (!offered.length && !o.meeting) { text.push(`Pick a time: ${o.all}`); html.push(`<p style="margin:0 0 16px">${link(o.all, 'See open times and pick one')}</p>`); }
  if (o.meeting) {
    const d = new Date(o.meeting.start);
    text.push(...(o.meeting.meet ? [`Google Meet: ${o.meeting.meet}`] : []), `Change the time: ${o.all}`);
    html.push(table(`<tr><td style="border:1px solid #b7e0cf;border-radius:8px;background:#f3fbf7;padding:14px 16px;${FONT};font-size:15px;line-height:22px;color:#14532d"><strong style="font-weight:600">${dayOf(d)}</strong><br>${timeOf(d)} <span style="color:#5b6472;font-size:13px">(${clock(d)} UTC), 30 minutes</span>`
      + `${o.meeting.meet ? `<br>${link(o.meeting.meet, 'Join with Google Meet')}` : ''}</td></tr>`) + `<p style="margin:0 0 16px">${link(o.all, 'Change the time')}</p>`);
  }
  const doc = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0"><div style="max-width:560px;${FONT};font-size:15px;line-height:23px;color:#1f2937">`
    + html.join('') + (foot ? `<p style="margin:24px 0 0;color:#5b6472;font-size:14px;line-height:21px">${esc(foot).replace(/\n/g, '<br>')}</p>` : '') + '</div></body></html>';
  return { text: text.join('\n\n') + (at < 0 ? '' : body.slice(at)), html: doc };
}
