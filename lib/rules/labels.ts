/** How each reading of a reply is named on screen. Four labels matter for selling; the rest are housekeeping. */
export const LABELS = ['Interested', 'Hesitant', 'Needs more info', 'Not interested'] as const;
export const REPLY_LABEL: Record<string, string> = {
  interested: 'Interested', accepts_time: 'Interested', suggests_time: 'Interested', declines_times: 'Interested',
  maybe: 'Hesitant', question: 'Needs more info', not_interested: 'Not interested', unsubscribe: 'Not interested',
  out_of_office: 'Away', unclear: 'Unclear', bounced: 'Bounced',
};
export const LABEL_TONE: Record<string, 'success' | 'warning' | 'info' | 'neutral' | 'danger'> = {
  Interested: 'success', Hesitant: 'warning', 'Needs more info': 'info', 'Not interested': 'neutral', Away: 'neutral', Unclear: 'danger', Bounced: 'danger',
};
