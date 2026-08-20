/**
 * The words themselves.
 *
 * The panel test proves a burn REACHES a person; this proves what reaches them
 * is worth reading. They are different failures: a notice wired perfectly to the
 * gate and worded as "error: pairing failed" would pass the first and leave the
 * designer exactly as stuck as the silence did.
 */

import { describe, expect, it } from 'vitest';
import { describePairingBurn } from '@/features/canvas-sync';

describe('what a person is told when their pairing window was cancelled', () => {
  it('names the attack rather than reporting a failure', () => {
    const notice = describePairingBurn({ codesBurned: 1, guesses: 5 });

    // "Cancelled" and "guessing" in the same breath. A headline saying only that
    // the code stopped working describes the symptom the person already has.
    expect(notice.headline).toContain('cancelled');
    expect(notice.headline).toContain('guessing at it');
  });

  it('rules out the boring explanation in the same breath as the alarm', () => {
    // THE criterion. Expiry and cancellation-under-attack both end as a code
    // that does not work, they are announced nowhere else, and only one of them
    // is worth being alarmed by — so the distinction has to be in these words or
    // it does not exist anywhere.
    const notice = describePairingBurn({ codesBurned: 1, guesses: 5 });

    expect(notice.detail).toContain('not your code running out of time');
    expect(notice.detail).toContain('means nothing');
  });

  it('offers a way out, and says what a second cancellation would mean', () => {
    const notice = describePairingBurn({ codesBurned: 1, guesses: 5 });

    expect(notice.next).toContain('Show a new pairing code');
    // The recurrence is the whole diagnosis: one burn is an incident, a second
    // is a tab still open. A person told only "try again" would loop.
    expect(notice.next).toContain('If that one is cancelled');
    expect(notice.next).toContain('close any browser tab or app you do not recognise');
  });

  it('counts what went, in sentences rather than in fields', () => {
    const one = describePairingBurn({ codesBurned: 1, guesses: 5 });
    expect(one.detail).toContain('5 wrong guesses');
    expect(one.detail).toContain('your pairing code and cancelled it');

    // Several live codes at once is the ordinary consequence of pressing Show
    // pairing code twice, and they all go together — so the sentence has to be
    // able to say so rather than describing one code that no longer exists.
    const several = describePairingBurn({ codesBurned: 3, guesses: 5 });
    expect(several.detail).toContain('your 3 live pairing codes and cancelled all of them');
  });

  it('stays grammatical at a count no cap makes likely', () => {
    // The cap is five, so one guess never burns anything today. The plural is
    // still written out because a number is a number: "1 wrong guesses" reads as
    // nobody having looked at this, which is the one impression a security alarm
    // cannot afford to give.
    expect(describePairingBurn({ codesBurned: 1, guesses: 1 }).detail).toContain('1 wrong guess ');
  });
});
