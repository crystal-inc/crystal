import type { BrowserHost } from '@/platform/BrowserHost';

/**
 * What a background capture holds the lane for: a prepared page kept for the element picker,
 * or a whole page captured ahead of Insert page.
 */
export type BackgroundCaptureKind = 'element' | 'page';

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
   */
  acquire(
    kind: BackgroundCaptureKind,
    signal: AbortSignal,
  ): Promise<BackgroundCaptureLease | null>;
}

interface Waiter {
  kind: BackgroundCaptureKind;
  grant(lease: BackgroundCaptureLease): void;
}

/**
 * The one background capture a host runs at a time, whichever browser tab asks.
 *
 * A host runs `maxCaptureSessions` hidden captures at once. Work nobody asked for yet may hold
 * all but one of them, so a capture the user asks for always finds a session — with the native
 * host's two, background work runs one at a time.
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
  let held = 0;
  const waiting: Waiter[] = [];
  const next = () => {
    while (held < capacity && waiting.length) {
      const index = waiting.findIndex((waiter) => waiter.kind === 'element');
      const [waiter] = waiting.splice(index < 0 ? 0 : index, 1);
      held++;
      let released = false;
      waiter!.grant({
        release() {
          if (released) return;
          released = true;
          held--;
          next();
        },
      });
    }
  };
  return {
    acquire(kind, signal) {
      if (capacity === 0 || signal.aborted) return Promise.resolve(null);
      return new Promise((resolve) => {
        const waiter: Waiter = {
          kind,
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
  };
}
