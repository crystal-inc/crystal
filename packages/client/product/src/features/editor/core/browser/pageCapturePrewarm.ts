import { createCacheScope } from '@repo/shared';
import type {
  BrowserCaptureRequest,
  BrowserCaptureResult,
  BrowserHost,
} from '@/platform/BrowserHost';
import {
  captureInForeground,
  type BackgroundCaptureLane,
  type BackgroundCaptureLease,
} from './backgroundCaptureLane';
import type { KeptCaptures } from './keptCaptures';

/** How long a page must sit loaded and unchanged before it is captured ahead of time. */
export const PAGE_PREWARM_DELAY_MS = 750;

/** One page to capture: the request a click on Insert page would make, and what it is for. */
export interface PageCaptureTarget {
  /** The document, address, viewport and density the request captures; equal keys, equal pages. */
  readonly key: string;
  readonly request: BrowserCaptureRequest;
}

export interface PageCapturePrewarm {
  /**
   * The page the browser now shows (`null`: none to capture ahead of time — no page, an error
   * page, a document still loading, or one the prewarm policy keeps to clicks), and whether
   * background work may run for it — false while the browser cannot be seen, which also drops
   * what was captured. A different key drops what was captured for the last one.
   */
  observe(target: PageCaptureTarget | null, canStart: boolean): void;
  /**
   * The page changed in a way its address does not show — the user typed, clicked or focused
   * it: what was captured may no longer be what a fresh load answers, so it is dropped and
   * captured again once the page is stable.
   */
  invalidate(): void;
  /**
   * Insert page's capture of `target`: the one captured ahead of time, the one under way, or a
   * fresh one. Never rejects. Whatever the background capture met is never reported on its
   * own; a background failure is retried here, in the foreground, and that answer is the one
   * the user sees.
   */
  capture(target: PageCaptureTarget): Promise<BrowserCaptureResult>;
  /** Cancels the work under way and drops what was captured. Terminal. */
  dispose(): void;
}

interface Entry {
  readonly key: string;
  readonly result: Promise<BrowserCaptureResult>;
  /** Cancels this capture; a no-op once anyone awaits it. */
  readonly abort: () => void;
  /** Someone waits for this result; it is never cancelled from under them. */
  awaited: boolean;
  /** Started ahead of time rather than by a click. */
  readonly background: boolean;
  /** Still waiting for the background lane: nothing has been loaded yet. */
  readonly queued: boolean;
}

/** A background capture that met these is retried once the page is stable again. */
const TRANSIENT = new Set(['busy', 'cancelled']);

/**
 * Captures the page a browser tab shows ahead of Insert page, so the click costs only turning the
 * result into layers.
 *
 * Cache contract — owner: one browser tab (`useBrowserCaptureActions`); validity: one
 * `PageCaptureTarget.key` (document, address, viewport, density), for at most
 * `KEPT_CAPTURE_TTL_MS`, dropped sooner the moment the tab shows another key, is hidden, sees
 * the page change under the user's hand (`invalidate`), or is disposed; capacity: one page,
 * kept in the host's shared `kept` budget. A capture is started once the target has been
 * stable for `PAGE_PREWARM_DELAY_MS` and the tab can be seen, through the host's background
 * lane, and only once per key between invalidations; one that finishes after its key was
 * dropped is discarded.
 */
export function createPageCapturePrewarm(
  host: Required<Pick<BrowserHost, 'capturePage'>>,
  lane: BackgroundCaptureLane,
  kept: KeptCaptures,
): PageCapturePrewarm {
  const scope = createCacheScope();
  /** The page being captured for the current key. */
  const current = scope.slot<Entry | null>(null);
  /** The key a background capture has answered for: it is not captured again until invalidated. */
  const settled = scope.slot<string | null>(null);
  scope.own(() => kept.clear());
  let target: PageCaptureTarget | null = null;
  let canStart = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  /** Drops what was captured, cancelling a capture unless someone waits for it. */
  const drop = () => {
    const entry = current.current;
    if (entry && !entry.awaited) entry.abort();
    scope.clear();
  };

  const start = (
    captureTarget: PageCaptureTarget,
    background: boolean,
  ): Entry => {
    const controller = new AbortController();
    const token = scope.capture();
    const state = { queued: background };
    const run = () =>
      host.capturePage({ ...captureTarget.request, signal: controller.signal });
    const result = (async (): Promise<BrowserCaptureResult> => {
      let lease: BackgroundCaptureLease | null = null;
      if (background) {
        // A capture the user asked for may take this one's session; one a click already
        // waits for is theirs, and keeps it.
        lease = await lane.acquire('page', controller.signal, () => {
          if (entry.awaited) return false;
          controller.abort();
          return true;
        });
        state.queued = false;
        if (!lease)
          return {
            ok: false,
            error: 'cancelled',
            message: 'The capture was cancelled.',
          };
      }
      try {
        return await (background ? run() : captureInForeground(lane, run));
      } catch {
        return {
          ok: false,
          error: 'capture-failed',
          message: 'This page could not be captured.',
        };
      } finally {
        lease?.release();
      }
    })();
    // Read by the lane's `yieldLane` only once a preemption comes, long after this is set.
    const entry: Entry = {
      key: captureTarget.key,
      result,
      abort: () => controller.abort(),
      awaited: !background,
      background,
      get queued() {
        return state.queued;
      },
    };
    current.current = entry;
    void result.then((outcome) => {
      // Dropped meanwhile: whoever awaited it has it; nothing is kept.
      if (!scope.isCurrent(token) || current.current !== entry) return;
      current.current = null;
      if (outcome.ok) {
        kept.set(entry.key, outcome);
        if (background) settled.current = entry.key;
      } else if (background && !TRANSIENT.has(outcome.error))
        settled.current = entry.key;
      // Another capture held the session, or this one was preempted: not the page failing.
      else if (background) schedule();
    });
    return entry;
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = undefined;
    if (disposed || !target || !canStart) return;
    const pending = target;
    if (current.current?.key === pending.key || settled.current === pending.key)
      return;
    timer = setTimeout(() => {
      timer = undefined;
      if (
        disposed ||
        target !== pending ||
        current.current?.key === pending.key
      )
        return;
      start(pending, true);
    }, PAGE_PREWARM_DELAY_MS);
  };

  const capture = (
    captureTarget: PageCaptureTarget,
  ): Promise<BrowserCaptureResult> => {
    if (disposed) return host.capturePage(captureTarget.request);
    clearTimeout(timer);
    timer = undefined;
    const ready = kept.get(captureTarget.key);
    if (ready) return Promise.resolve(ready);
    const entry = current.current;
    // Loading ahead of time: the click waits for that load and nothing else. One still waiting
    // its turn behind other background work would make the click wait for that work too, so
    // it is given up for a capture of the click's own.
    if (entry?.key === captureTarget.key && !entry.queued) {
      entry.awaited = true;
      return entry.result.then((outcome) =>
        // A background attempt's failure is not the user's: they get their own attempt.
        !outcome.ok && entry.background ? capture(captureTarget) : outcome,
      );
    }
    if (entry) drop();
    return start(captureTarget, false).result;
  };

  return {
    observe(next, nextCanStart) {
      if (disposed) return;
      // Another document, address or density: what was captured is for a page no longer shown.
      // A hidden tab keeps nothing either.
      if (target?.key !== next?.key || !nextCanStart) drop();
      target = next;
      canStart = nextCanStart;
      if (canStart) schedule();
      else {
        clearTimeout(timer);
        timer = undefined;
      }
    },
    invalidate() {
      if (disposed) return;
      drop();
      schedule();
    },
    capture,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      // The tab is gone: nothing it started is wanted any more, awaited or not.
      current.current?.abort();
      scope.dispose();
    },
  };
}
