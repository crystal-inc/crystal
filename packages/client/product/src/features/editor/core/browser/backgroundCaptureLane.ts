import type { BrowserCaptureResult, BrowserHost } from '@/platform/BrowserHost';

/**
 * What a background capture holds the lane for: a prepared page kept for the element picker,
 * or a whole page captured ahead of Insert page.
 */
export type BackgroundCaptureKind = 'element' | 'page';

/**
 * The longest a capture the user asked for waits for preempted background work to let its
 * sessions go before it tries again anyway. A preempted holder closes its session as soon as
 * it hears; this only bounds a host whose close never answers.
 */
export const PREEMPT_RELEASE_WAIT_MS = 2_000;

export interface BackgroundCaptureLease {
  /** Gives the lane to the next waiter. Idempotent. */
  release(): void;
}

export interface BackgroundCaptureLane {
  /**
   * Waits for the lane: answers a lease once this kind's turn comes, or `null` when `signal`
   * ends the wait first (or the host can spare no session for background work at all).
   * Element preparations go before page captures, whatever order they asked in, so a page
   * captured ahead of time never starves the picker.
   *
   * `yieldLane` is how a capture the user asks for takes the holder's session: it stops the
   * holder's work and closes its session, and the holder releases its lease once it has. It
   * answers `false` to keep the lane — work someone already waits for is never taken from
   * under them.
   */
  acquire(
    kind: BackgroundCaptureKind,
    signal: AbortSignal,
    yieldLane?: () => boolean,
  ): Promise<BackgroundCaptureLease | null>;
  /**
   * A capture the user asked for found the host `busy`: every holder that can yields, and once
   * they have let their sessions go (or `PREEMPT_RELEASE_WAIT_MS` has passed), `retry` runs.
   * No background work takes the lane between the holders yielding and `retry` starting.
   */
  preempt<T>(retry: () => Promise<T>): Promise<T>;
}

/**
 * A capture the user asked for, run through `lane`: a `busy` answer — background work, in this
 * tab or another of the host, holding the session it needed — preempts that work and tries once
 * more. A foreground capture always wins over background work.
 */
export async function captureInForeground(
  lane: BackgroundCaptureLane,
  capture: () => Promise<BrowserCaptureResult>,
): Promise<BrowserCaptureResult> {
  const first = await capture();
  if (first.ok || first.error !== 'busy') return first;
  return lane.preempt(capture);
}

interface Waiter {
  kind: BackgroundCaptureKind;
  yieldLane?: () => boolean;
  grant(lease: BackgroundCaptureLease): void;
}

interface Holder {
  readonly yieldLane?: () => boolean;
  readonly released: Promise<void>;
}

/**
 * The background captures a host runs, whichever browser tab asks.
 *
 * A host runs `maxCaptureSessions` hidden captures at once. Work nobody asked for yet may hold
 * all but one of them, so a capture the user asks for usually finds a session — with the native
 * host's two, background work runs one at a time. When it does not (another tab's click holds
 * the other session), `preempt` takes the background one.
 */
export function backgroundCaptureLane(
  host: Pick<BrowserHost, 'maxCaptureSessions'>,
): BackgroundCaptureLane {
  let lane = lanes.get(host);
  if (!lane) {
    lane = createLane(Math.max(0, (host.maxCaptureSessions ?? 1) - 1));
    lanes.set(host, lane);
  }
  return lane;
}

/** One lane per host object, for as long as the host lives. */
const lanes = new WeakMap<object, BackgroundCaptureLane>();

function createLane(capacity: number): BackgroundCaptureLane {
  const holders = new Set<Holder>();
  const waiting: Waiter[] = [];
  /** Preemptions between their holders yielding and their retry starting. */
  let suspended = 0;
  const next = () => {
    while (suspended === 0 && holders.size < capacity && waiting.length) {
      const index = waiting.findIndex((waiter) => waiter.kind === 'element');
      const [waiter] = waiting.splice(index < 0 ? 0 : index, 1);
      waiter!.grant(hold(waiter!.yieldLane));
    }
  };
  /** Holds one place in the lane until the lease is released. */
  const hold = (yieldLane?: () => boolean): BackgroundCaptureLease => {
    let release!: () => void;
    const holder: Holder = {
      yieldLane,
      released: new Promise<void>((resolve) => {
        release = resolve;
      }),
    };
    holders.add(holder);
    let released = false;
    return {
      release() {
        if (released) return;
        released = true;
        holders.delete(holder);
        release();
        next();
      },
    };
  };
  return {
    acquire(kind, signal, yieldLane) {
      if (capacity === 0 || signal.aborted) return Promise.resolve(null);
      return new Promise((resolve) => {
        const waiter: Waiter = {
          kind,
          yieldLane,
          grant(lease) {
            signal.removeEventListener('abort', abandon);
            // Granted after the wait was given up: hand the lane straight on.
            if (signal.aborted) {
              lease.release();
              resolve(null);
            } else resolve(lease);
          },
        };
        const abandon = () => {
          const index = waiting.indexOf(waiter);
          if (index >= 0) waiting.splice(index, 1);
          resolve(null);
        };
        signal.addEventListener('abort', abandon, { once: true });
        waiting.push(waiter);
        next();
      });
    },
    async preempt(retry) {
      suspended++;
      let resumed = false;
      const resume = () => {
        if (resumed) return;
        resumed = true;
        suspended--;
        next();
      };
      try {
        const yielded = [...holders]
          .filter((holder) => holder.yieldLane?.() === true)
          .map((holder) => holder.released);
        if (yielded.length) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            Promise.all(yielded),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, PREEMPT_RELEASE_WAIT_MS);
            }),
          ]);
          clearTimeout(timer);
        }
        // `retry` claims its session synchronously as it starts; only then may background work
        // take the lane again.
        const started = retry();
        resume();
        return await started;
      } finally {
        resume();
      }
    },
  };
}
