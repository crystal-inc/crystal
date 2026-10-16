import { createCacheScope } from '@repo/shared';
import type {
  BrowserCaptureRequest,
  BrowserCaptureResult,
  BrowserHost,
  PreparedBrowserCapture,
} from '@/platform/BrowserHost';
import {
  captureInForeground,
  type BackgroundCaptureLane,
  type BackgroundCaptureLease,
} from './backgroundCaptureLane';
import { KEPT_CAPTURE_TTL_MS, type KeptCaptures } from './keptCaptures';

/** How long the picker must be on over one unchanged page before that page is prepared. */
export const ELEMENT_PREPARE_DELAY_MS = 400;
/**
 * How long a preparation that found the host `busy` (another capture held the session) or was
 * preempted waits before it is tried again.
 */
export const ELEMENT_PREPARE_RETRY_MS = 2_000;
/** A prepared page nobody captured from for this long is closed, freeing its session. */
export const PREPARED_PAGE_IDLE_MS = 5 * 60_000;
/**
 * The longest a closing prepared page keeps the background lane. Closing frees a host session;
 * a host whose close never answers must not hold the lane with it.
 */
export const PREPARED_CLOSE_RELEASE_MS = 5_000;
/** Picked elements kept per page, most recent last. */
export const MAX_KEPT_PICKS = 4;

/** The page element captures load: what the picker's Insert and Copy ask for, at the pane's size. */
export interface ElementCapturePage {
  /** The document, address, pane size and density; equal keys, equal pages. */
  readonly key: string;
  readonly url: string;
  readonly viewport: BrowserCaptureRequest['viewport'];
}

export interface ElementCaptureWarmup {
  /**
   * The page elements are picked from now (`null`: none to capture from), and whether a
   * prepared load of it is wanted — the picker is on, the page has loaded and the browser can
   * be seen. A different key closes the prepared page and forgets every element captured for
   * the last one; not wanting it closes the prepared page and forgets the elements too.
   */
  observe(page: ElementCapturePage | null, wanted: boolean): void;
  /**
   * The page changed in a way its address does not show — the user typed, clicked or focused
   * it: the elements captured from it are forgotten.
   */
  invalidate(): void;
  /**
   * The picked element of `request` on `page`: captured before, captured from the prepared load,
   * or from a fresh one when there is none. Never rejects.
   */
  capture(
    page: ElementCapturePage,
    request: BrowserCaptureRequest,
  ): Promise<BrowserCaptureResult>;
  /** Closes the prepared page and forgets every captured element. Terminal. */
  dispose(): void;
}

interface Warm {
  readonly key: string;
  readonly controller: AbortController;
  /** Settles with the prepared page, or `null` when it could not be prepared or was closed. */
  readonly prepared: Promise<PreparedBrowserCapture | null>;
  /** The lane is held and the page is loading or loaded; false while it waits for its turn. */
  readonly started: boolean;
  /** When the page finished preparing (`Date.now()`); a pick from an older load is not trusted. */
  readonly preparedAt: number | null;
  idle?: ReturnType<typeof setTimeout>;
  close(): void;
}

/**
 * Keeps one prepared, hidden load of the page while the element picker is on, so a picked
 * element's Insert or Copy costs that element alone: preparing the page (fonts, images, the
 * full-height lazy-content pass, settled animations) is page-wide, and is done once.
 *
 * Cache contract — owner: one browser tab (`useBrowserCaptureActions`); validity: one
 * `ElementCapturePage.key` (document, address, pane size, density) while the picker is on, each
 * pick for at most `KEPT_CAPTURE_TTL_MS`, dropped sooner the moment the tab shows another key,
 * the picker goes off or the tab hides, the page changes under the user's hand
 * (`invalidate`), or on `dispose`; capacity: `MAX_KEPT_PICKS` elements in the host's shared
 * `kept` budget, plus one prepared page holding one of the host's sessions, closed after
 * `PREPARED_PAGE_IDLE_MS` unused and not captured from once older than `KEPT_CAPTURE_TTL_MS`.
 * A capture that finishes after its key was dropped is answered, never kept.
 */
export function createElementCaptureWarmup(
  host: Required<Pick<BrowserHost, 'capturePage' | 'prepareCapture'>>,
  lane: BackgroundCaptureLane,
  kept: KeptCaptures,
): ElementCaptureWarmup {
  const scope = createCacheScope();
  /** The picks kept for the current page, oldest first; their results live in `kept`. */
  const picks = scope.set<string>();
  scope.own(() => kept.clear());
  /** The key whose preparation failed: it is not tried again until the page changes. */
  const failed = scope.slot<string | null>(null);
  let warm: Warm | null = null;
  let page: ElementCapturePage | null = null;
  let wanted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const closeWarm = () => {
    warm?.close();
    warm = null;
  };

  const touch = (entry: Warm) => {
    clearTimeout(entry.idle);
    entry.idle = setTimeout(() => {
      if (warm === entry) closeWarm();
    }, PREPARED_PAGE_IDLE_MS);
  };

  const prepare = (target: ElementCapturePage): Warm => {
    const controller = new AbortController();
    let lease: BackgroundCaptureLease | null = null;
    let handle: PreparedBrowserCapture | null = null;
    let closed = false;
    const progress = { started: false, preparedAt: null as number | null };
    /** Closes the prepared page, then gives up the lane — at the latest after a bound. */
    const letGo = (prepared: PreparedBrowserCapture | null) => {
      const held = lease;
      lease = null;
      if (!prepared) return held?.release();
      const bound = setTimeout(
        () => held?.release(),
        PREPARED_CLOSE_RELEASE_MS,
      );
      void prepared
        .close()
        .catch(() => undefined)
        .finally(() => {
          clearTimeout(bound);
          held?.release();
        });
    };
    /** No longer this tab's prepared page: a later observe or capture may prepare another. */
    const forget = () => {
      if (warm === entry) warm = null;
    };
    const entry: Warm = {
      key: target.key,
      controller,
      get started() {
        return progress.started;
      },
      get preparedAt() {
        return progress.preparedAt;
      },
      prepared: (async () => {
        lease = await lane.acquire('element', controller.signal, () => {
          // A capture the user asked for needs this session: let it go, and prepare again
          // once that capture has had its turn.
          forget();
          entry.close();
          retryLater();
          return true;
        });
        if (!lease) return null;
        progress.started = true;
        let outcome: Awaited<ReturnType<typeof host.prepareCapture>>;
        try {
          outcome = await host.prepareCapture({
            url: target.url,
            viewport: target.viewport,
            signal: controller.signal,
          });
        } catch {
          outcome = {
            ok: false,
            error: 'capture-failed',
            message: 'This page could not be captured.',
          };
        }
        if (!outcome.ok) {
          letGo(null);
          forget();
          if (controller.signal.aborted) return null;
          // Another capture held the session it needed: that is not this page failing.
          if (outcome.error === 'busy') retryLater();
          else failed.current = target.key;
          return null;
        }
        handle = outcome.prepared;
        // Closed while it was being prepared: it is let go at once.
        if (closed) {
          letGo(handle);
          return null;
        }
        progress.preparedAt = Date.now();
        return handle;
      })(),
      close() {
        if (closed) return;
        closed = true;
        clearTimeout(entry.idle);
        controller.abort();
        if (handle) letGo(handle);
      },
    };
    touch(entry);
    return entry;
  };

  const schedule = (delay = ELEMENT_PREPARE_DELAY_MS) => {
    clearTimeout(timer);
    timer = undefined;
    if (disposed || !wanted || !page || warm || failed.current === page.key)
      return;
    const pending = page;
    timer = setTimeout(() => {
      timer = undefined;
      if (disposed || !wanted || page !== pending || warm) return;
      warm = prepare(pending);
    }, delay);
  };
  const retryLater = () => schedule(ELEMENT_PREPARE_RETRY_MS);

  /** The prepared page for `key`, when one is loaded or loading for it right now. */
  const preparedFor = async (
    key: string,
  ): Promise<{ warm: Warm; prepared: PreparedBrowserCapture } | null> => {
    const entry = warm;
    // One still waiting for its turn would make the click wait for other work too.
    if (!entry || entry.key !== key || !entry.started) return null;
    const prepared = await entry.prepared;
    if (!prepared || warm !== entry) return null;
    // Loaded too long ago to stand for the page now: a fresh load answers, and the picker
    // gets a newer prepared page behind it.
    if (Date.now() - (entry.preparedAt ?? 0) > KEPT_CAPTURE_TTL_MS) {
      closeWarm();
      schedule();
      return null;
    }
    return { warm: entry, prepared };
  };

  const captureFrom = async (
    target: ElementCapturePage,
    request: BrowserCaptureRequest,
  ): Promise<BrowserCaptureResult> => {
    const ready = await preparedFor(target.key);
    if (ready && request.rootPath !== undefined) {
      touch(ready.warm);
      const result = await ready.prepared.captureRoot({
        path: request.rootPath,
        ...(request.rootTag !== undefined ? { tag: request.rootTag } : {}),
      });
      if (result.ok || result.error !== 'expired') return result;
      // The prepared page is gone (its session closed): this element loads afresh, and the
      // picker gets a new prepared page behind it.
      if (warm === ready.warm) closeWarm();
      schedule();
    }
    return captureInForeground(lane, () => host.capturePage(request));
  };

  /** Forgets every pick, keeping the prepared page. */
  const forgetPicks = () => {
    picks.clear();
    kept.clear();
  };

  return {
    observe(next, nextWanted) {
      if (disposed) return;
      if (next?.key !== page?.key) {
        closeWarm();
        scope.clear();
      }
      page = next;
      // Turning the picker on again tries a page whose preparation failed once more.
      if (!wanted && nextWanted) failed.current = null;
      wanted = nextWanted && !!next;
      if (!wanted) {
        clearTimeout(timer);
        timer = undefined;
        closeWarm();
        // The picker is off or the tab is hidden: what it picked is not kept for later.
        forgetPicks();
      } else schedule();
    },
    invalidate() {
      if (!disposed) forgetPicks();
    },
    async capture(target, request) {
      if (disposed) return host.capturePage(request);
      const pick = `${target.key}\n${request.rootPath ?? ''}\n${request.rootTag ?? ''}`;
      const ready = kept.get(pick);
      if (ready) return ready;
      const token = scope.capture();
      const result = await captureFrom(target, request);
      if (
        result.ok &&
        scope.isCurrent(token) &&
        wanted &&
        page?.key === target.key &&
        kept.set(pick, result)
      ) {
        picks.delete(pick);
        picks.add(pick);
        // Past the per-page count, the oldest pick goes; the host's budget may already have
        // taken it.
        for (const oldest of picks) {
          if (picks.size <= MAX_KEPT_PICKS) break;
          picks.delete(oldest);
          kept.delete(oldest);
        }
      }
      return result;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearTimeout(timer);
      closeWarm();
      scope.dispose();
    },
  };
}
