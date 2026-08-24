/**
 * What to tell the person at the keyboard when their pairing window was
 * attacked.
 *
 * The pairing code is the only gate on the bridge, so the shell caps how many
 * times it may be guessed and cancels it at the cap. That cancellation is itself
 * a denial of service — a page that can reach the loopback port can end every
 * window the user opens, five guesses at a time — and the only thing that makes
 * it the better trade than delaying the guesser is that it is LOUD. This file is
 * where it becomes loud. Without it, burning a code is exactly as silent as the
 * brute force it replaced: a designer reads a code out of Crystal, types it into
 * the other tool, is refused, presses for another, and is told nothing while the
 * cycle repeats for as long as the attacking tab stays open.
 *
 * The wording lives HERE rather than in `@repo/canvas-sync` because a burn is a
 * fact about the shell's GATE, not about the sync protocol. Nothing in the
 * protocol's vocabulary describes it, no frame carries it, and the client is
 * deliberately told nothing — the whole point is that this is a sentence for the
 * person watching Crystal.
 */

import type { LocalBridgePairingBurnV1 } from '@/platform';

/**
 * A burned pairing window, in the three things a person needs from it: what
 * happened, why it is not the boring explanation, and what to do now.
 *
 * Three named sentences rather than one paragraph, because they answer three
 * different questions and a surface may want to weight them differently — the
 * headline is the alarm, and the other two are what stop the alarm from being
 * one more thing that cannot be acted on.
 */
export interface CanvasSyncPairingBurnNotice {
  /** The alarm itself: what happened, in a designer's words. */
  readonly headline: string;
  /** The counts, and the sentence that rules out the benign explanation. */
  readonly detail: string;
  /** What to do now, including what a second cancellation would mean. */
  readonly next: string;
}

/**
 * Say that a pairing window was cancelled, and why it is worth reading.
 *
 * The second sentence of `detail` is doing the work the ticket asked for: a code
 * that quietly runs out of time and a code that was cancelled under attack both
 * end with a code that no longer works, and only one of them is worth being
 * alarmed by. Expiry is not announced anywhere — it is the ordinary end of a
 * code's life and the panel already says how long that life is — so this has to
 * be the thing that names the difference, in the same breath as the alarm.
 */
export function describePairingBurn(
  burn: LocalBridgePairingBurnV1,
): CanvasSyncPairingBurnNotice {
  // Plural forms rather than a bare count, because these sentences are the
  // deliverable — a person reading "1 wrong guesses" learns that nobody looked
  // at this, which is not the impression a security alarm can afford to give.
  const guesses = `${burn.guesses} wrong guess${burn.guesses === 1 ? '' : 'es'}`;
  // The shell reports a burn only when a code was actually live, so this is
  // never zero. It is more than one only when the person asked for several
  // codes without using them, and then all of them went together.
  const codes =
    burn.codesBurned === 1
      ? 'your pairing code and cancelled it'
      : `your ${burn.codesBurned} live pairing codes and cancelled all of them`;

  return {
    headline: 'Pairing code cancelled — something on this machine was guessing at it.',
    detail:
      `Crystal checked ${guesses} against ${codes}, rather than let the guessing carry on ` +
      'until one of them worked. This is not your code running out of time — that happens ' +
      'quietly, on its own, and means nothing.',
    next:
      'Show a new pairing code and carry on; pairing still works. If that one is cancelled ' +
      'too, something on this machine is still guessing at it — close any browser tab or app ' +
      'you do not recognise, or press Stop until you have.',
  };
}
