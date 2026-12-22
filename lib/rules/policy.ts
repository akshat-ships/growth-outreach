/**
 * What happens after a reply is read. The model only says what the reply means; this decides what is done about it.
 * Sure they're interested: send times. Sure they're not: stop. Anything in between: a person decides.
 */
import type { ReplyRead } from '../ai';

export type Act = 'slots' | 'book' | 'new_slots' | 'drop' | 'wait' | 'noted' | 'answer' | 'ask_you';
export const ACT: Record<Act, string> = {
  slots: 'Send times', book: 'Check the time and book it', new_slots: 'Offer other times', drop: 'Stop, no reply', wait: 'Wait until they are back',
  noted: 'No reply needed', answer: 'Answer from approved facts', ask_you: 'Ask you first',
};
/** Naming a time is concrete, so it needs a little less certainty than reading an attitude. */
export const TIME_SURE = 0.75;

export function decide(r: ReplyRead, o: { sureAt: number; answerQuestions: boolean; booked: boolean }): { act: Act; why: string } {
  const pct = `${Math.round(r.confidence * 100)}% sure`, ask = (why: string) => ({ act: 'ask_you' as const, why });
  if (r.intent === 'unsubscribe') return { act: 'drop', why: 'They asked to stop' };
  if (r.intent === 'out_of_office') return { act: 'wait', why: 'An automatic reply' };
  if (r.intent === 'unclear') return ask('The reply is not clear');
  if (r.intent === 'maybe') return ask('They are hesitant');
  if (r.doubt) return ask(`Not certain: ${r.doubt}`);
  if (r.intent === 'question') return !o.answerQuestions ? ask('They want more information first') : r.confidence < TIME_SURE ? ask(`Only ${pct}`) : { act: 'answer', why: 'They asked for information' };
  if (r.intent === 'interested' || r.intent === 'not_interested') {
    if (r.confidence < o.sureAt) return ask(`Only ${pct}, and acting alone needs ${Math.round(o.sureAt * 100)}%`);
    if (r.intent === 'not_interested') return o.booked ? ask('They have a call booked') : { act: 'drop', why: `A clear no, ${pct}` };
    return !o.booked ? { act: 'slots', why: `A clear yes, ${pct}` } : r.questions.length ? ask('They asked something before the call') : { act: 'noted', why: 'The call is already booked' };
  }
  if (r.confidence < TIME_SURE) return ask(`Only ${pct} about the time`);
  if (r.intent === 'declines_times') return { act: 'new_slots', why: 'None of the times suited them' };
  if (r.intent === 'accepts_time' ? !r.slot : !r.time) return ask('They agreed to a time, but not clearly which');
  return { act: 'book', why: 'They named a time' };
}
