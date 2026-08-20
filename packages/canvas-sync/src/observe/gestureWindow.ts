/**
 * When to speak while somebody else's hand is still moving, and when to decide
 * that it has stopped.
 *
 * A client watches a document it does not own. The host tells it that something
 * changed; it never tells it that a pointer went down or came up. So a drag
 * arrives as a stream of announcements and its END arrives as nothing at all —
 * which is the whole asymmetry this module exists to handle, and the reason one
 * half of it is a measurement and the other half is a guess.
 *
 * Two timers, two different jobs:
 *
 * - **The tick.** While announcements keep arriving, report anyway, at most once
 *   per {@link LIVE_TICK_INTERVAL_MS}. Those reports are `'live'` — a preview of
 *   a hand that is demonstrably still moving, because it moved within the last
 *   interval. This is what turns a drag on the far side from a jump into a
 *   follow.
 * - **The quiet window.** When nothing has been announced for
 *   {@link FOREIGN_GESTURE_QUIET_MS}, report `'settle'`. This is the inference,
 *   and it is the only way to make one.
 *
 * ## The quiet window is a HEURISTIC. It is named as one here on purpose.
 *
 * There is no fact behind it. A pointer that is down and motionless produces
 * exactly the same silence as a pointer that has been released, and no design
 * tool this feature speaks to exposes the difference. Every number is therefore
 * a trade between two ways of being wrong, and both are worth stating plainly:
 *
 * - **Too short** and a designer who pauses mid-drag has their gesture cut in
 *   two. The cost is undo granularity — the movement lands as two entries
 *   instead of one. Nothing is lost, nothing is misplaced, and the next tick
 *   simply starts a new gesture from where the last one settled.
 * - **Too long** and the commit trails the release by that much. The cost is
 *   that the change stays a preview for longer, which matters if the connection
 *   dies in the meantime — an abandoned gesture is rolled back rather than kept,
 *   so a window nobody notices is one nobody loses work to.
 *
 * {@link FOREIGN_GESTURE_QUIET_MS} is 250ms because a moving pointer announces
 * something every frame — a gap of tens of milliseconds, not hundreds — so 250ms
 * is an order of magnitude longer than any stutter inside a continuous drag,
 * while still being at the very bottom of what a person perceives as a delay on
 * an ordinary one-off edit. It is not derived from anything; it is chosen, and
 * changing it needs an argument rather than a preference.
 *
 * ## What it deliberately does NOT do
 *
 * It does not decide whether there is anything worth sending. Whether a batch of
 * announcements turned out to be somebody else's edit or our own echo coming
 * back is the mirror's answer (`fileMirror.ts`), and a timer that also made that
 * decision would be a second, drifting opinion about what a change is.
 *
 * It carries no clock and creates no timers of its own: both are injected, so
 * every case here is a table test with fake timers rather than a wait.
 */

import type { SyncWritePhase } from '../protocol';

/**
 * How often a hand that is still moving is reported, in milliseconds.
 *
 * A measurement, unlike the window below: a report goes out because the far side
 * demonstrably moved within this interval, so nothing is being inferred. The
 * value is a budget rather than a threshold — twice a second is fast enough that
 * the other tool reads as following, and slow enough that a whole page read and
 * a reconcile per tick stay affordable on a real document.
 */
export const LIVE_TICK_INTERVAL_MS = 500;

/**
 * How long a watched document must say nothing before its gesture is taken to be
 * over, in milliseconds.
 *
 * A HEURISTIC — see this module's header for what it trades and why it is 250.
 */
export const FOREIGN_GESTURE_QUIET_MS = 250;

/** Whatever the host's timer function hands back. Never inspected. */
export type GestureTimer = unknown;

/** The two functions this module needs from whatever runtime it is in. */
export interface GestureTimers {
  readonly setTimer: (fn: () => void, ms: number) => GestureTimer;
  readonly clearTimer: (timer: GestureTimer) => void;
}

export interface LiveTicker {
  /** Something moved. */
  announce(): void;
  /** Drop anything pending without firing it. */
  cancel(): void;
}

/**
 * Speak at most once per interval while a hand keeps moving.
 *
 * The half of this module that is NOT a heuristic, and the reason it is written
 * once: a **debounce** — the shape almost every change-coalescer reaches for —
 * restarts its timer on every event and therefore never fires at all while
 * something is continuously moving, which is exactly the case a live gesture is.
 * This one is armed by the first announcement of a burst and re-armed only by
 * the first announcement AFTER it has fired, so a stream of any density produces
 * one report per {@link LIVE_TICK_INTERVAL_MS} and a single isolated event
 * produces one report an interval later.
 *
 * Both directions use it: a client watching a foreign document, and Crystal
 * watching the gesture its own user is making. Only the first has to guess when
 * the hand stopped.
 */
export function createLiveTicker(
  options: GestureTimers & { readonly tick: () => void; readonly tickMs?: number },
): LiveTicker {
  const tickMs = options.tickMs ?? LIVE_TICK_INTERVAL_MS;
  let timer: GestureTimer | undefined;

  return {
    announce() {
      if (timer !== undefined) return;
      timer = options.setTimer(() => {
        timer = undefined;
        options.tick();
      }, tickMs);
    },
    cancel() {
      if (timer === undefined) return;
      options.clearTimer(timer);
      timer = undefined;
    },
  };
}

export interface GestureWindowOptions extends GestureTimers {
  /**
   * Speak now, in this phase.
   *
   * Called with `'live'` from the tick and `'settle'` from the quiet window. It
   * is up to the caller whether the report is worth sending — see the header.
   */
  readonly report: (phase: SyncWritePhase) => void;
  /** Overridable so a test can state the interval it is asserting about. */
  readonly tickMs?: number;
  readonly quietMs?: number;
}

export interface GestureWindow {
  /** The watched document announced something. */
  announce(): void;
  /**
   * Forget everything pending, without reporting.
   *
   * For a connection that has gone away: a settle nobody can hear is not a
   * settle, and the far side has to be told by the state it reports when it
   * comes back rather than by a frame sent into a closed socket.
   */
  cancel(): void;
}

export function createGestureWindow(options: GestureWindowOptions): GestureWindow {
  const quietMs = options.quietMs ?? FOREIGN_GESTURE_QUIET_MS;
  const ticker = createLiveTicker({
    setTimer: options.setTimer,
    clearTimer: options.clearTimer,
    ...(options.tickMs === undefined ? {} : { tickMs: options.tickMs }),
    tick: () => options.report('live'),
  });

  let quiet: GestureTimer | undefined;

  const stopQuiet = (): void => {
    if (quiet === undefined) return;
    options.clearTimer(quiet);
    quiet = undefined;
  };

  return {
    announce() {
      // The quiet window measures the gap since the LAST announcement, so it
      // restarts on every one of them — the debounce shape, which is right for
      // this half and wrong for the other.
      stopQuiet();
      quiet = options.setTimer(() => {
        quiet = undefined;
        // A settle supersedes anything the ticker was about to say: the state
        // this reports is the state that stands, and a live preview of it a
        // moment later would re-open a gesture that has just been committed.
        ticker.cancel();
        options.report('settle');
      }, quietMs);
      ticker.announce();
    },

    cancel() {
      stopQuiet();
      ticker.cancel();
    },
  };
}
