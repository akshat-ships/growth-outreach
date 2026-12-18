export const STATUS = {
  discovered: 'Discovered', researching: 'Researching', icp_qualified: 'ICP Qualified',
  contact_identified: 'Contact Identified', pending_approval: 'Outreach Pending Approval', email_sent: 'Email Sent',
  replied: 'Replied', interested: 'Interested', meeting_scheduling: 'Meeting Scheduling', meeting_booked: 'Meeting Booked',
  not_a_fit: 'Not a Fit', rejected: 'Rejected', no_response: 'No Response', follow_up_due: 'Follow-up Due',
  contact_unavailable: 'Contact Unavailable', needs_review: 'Needs Human Review',
} as const;
export type Status = keyof typeof STATUS;
export const PIPELINE: Status[] = ['discovered', 'researching', 'icp_qualified', 'contact_identified', 'pending_approval', 'email_sent', 'replied', 'interested', 'meeting_scheduling', 'meeting_booked'];

const conv: Status[] = ['replied', 'interested', 'rejected', 'needs_review', 'meeting_scheduling'];
const NEXT: Record<Status, Status[]> = {
  discovered: ['researching', 'not_a_fit'],
  researching: ['icp_qualified', 'not_a_fit', 'needs_review'],
  icp_qualified: ['contact_identified', 'contact_unavailable', 'researching', 'not_a_fit', 'needs_review'],
  contact_identified: ['pending_approval', 'contact_unavailable', 'researching', 'not_a_fit', 'needs_review'],
  contact_unavailable: ['contact_identified', 'researching', 'not_a_fit'],
  pending_approval: ['email_sent', 'contact_identified', 'contact_unavailable', 'not_a_fit', 'needs_review'],
  email_sent: [...conv, 'follow_up_due', 'no_response'],
  follow_up_due: [...conv, 'email_sent', 'no_response'],
  no_response: conv,
  replied: [...conv, 'email_sent', 'follow_up_due', 'no_response'],
  interested: [...conv, 'follow_up_due', 'no_response'],
  meeting_scheduling: ['meeting_booked', ...conv, 'follow_up_due', 'no_response'],
  meeting_booked: ['replied', 'meeting_scheduling', 'rejected', 'needs_review'],
  needs_review: ['researching', 'icp_qualified', 'contact_identified', 'pending_approval', 'email_sent', 'meeting_booked', 'not_a_fit', 'no_response', ...conv],
  not_a_fit: ['researching', 'icp_qualified'],
  rejected: ['interested'], // only a person can reopen, see setStatus
};
export const canMove = (a: Status, b: Status) => a === b || NEXT[a].includes(b);
