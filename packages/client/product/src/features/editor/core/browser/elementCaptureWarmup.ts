import { createCacheScope } from '@repo/shared';
import type {
  BrowserCaptureRequest,
  BrowserCaptureResult,
  BrowserHost,
  PreparedBrowserCapture,
} from '@/platform/BrowserHost';
import type {
  BackgroundCaptureLane,
  BackgroundCaptureLease,
} from './backgroundCaptureLane';
import {
  capturedPayloadBytes,
  MAX_KEPT_CAPTURE_BYTES,
} from './capturedPayload';

/** How long the picker must be on over one unchanged page before that page is prepared. */
export const ELEMENT_PREPARE_DELAY_MS = 400;
/** A prepared page nobody captured from for this long is closed, freeing its session. */
export const PREPARED_PAGE_IDLE_MS = 5 * 60_000;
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
   * the last one; not wanting it closes the prepared page alone.
   */
  observe(page: ElementCapturePage | null, wanted: boolean): void;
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
  idle?: ReturnType<typeof setTimeout>;
  close(): void;
}

/**
 * Keeps one prepared, hidden load of the page while the element picker is on, so a picked
 * element's Insert or Copy costs that element alone: preparing the page (fonts, images, the
 * full-height lazy-content pass, settled animations) is page-wide, and is done once.
 *
 * Cache contract — owner: one browser tab (`useBrowserCaptureActions`); validity: one
 * `ElementCapturePage.key` (document, address, pane size, density), dropped the moment the tab
 * shows another, and on `dispose`; capacity: `MAX_KEPT_PICKS` elements, each kept only within
 * `MAX_KEPT_CAPTURE_BYTES`, plus one prepared page holding one of the host's sessions, closed
 * after `PREPARED_PAGE_IDLE_MS` unused. A capture that finishes after its key was dropped is
 * answered, never kept.
 */
export function createElementCaptureWarmup(
  host: Required<Pick<BrowserHost, 'capturePage' | 'prepareCapture'>>,
  lane: BackgroundCaptureLane,
): ElementCaptureWarmup {
  const scope = createCacheScope();
  /** Elements captured from the current page, by picker path and tag. */
  const picks = scope.boundedMap<string, BrowserCaptureResult>(MAX_KEPT_PICKS);
  /** The page key `picks` belongs to. */
  const picksKey = scope.slot<string | null>(null);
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
    const progress = { started: false };
    const entry: Warm = {
      key: target.key,
      controller,
      get started() {
        return progress.started;
      },
      prepared: (async () => {
        lease = await lane.acquire('element', controller.signal);
        if (!lease) return null;
        progress.started = true;
        const outcome = await host.prepareCapture({
          url: target.url,
          viewport: target.viewport,
          signal: controller.signal,
        });
        if (!outcome.ok) {
          lease.release();
          // Another capture held the session it needed: that is not this page failing.
          if (!controller.signal.aborted && outcome.error !== 'busy')
            failed.current = target.key;
          return null;
        }
        handle = outcome.prepared;
        // Closed while it was being prepared: it is let go at once.
        if (closed) {
          void handle.close().finally(() => lease?.release());
          return null;
        }
        return handle;
      })(),
      close() {
        if (closed) return;
        closed = true;
        clearTimeout(entry.idle);
        controller.abort();
        if (handle) void handle.close().finally(() => lease?.release());
      },
    };
    touch(entry);
    return entry;
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = undefined;
    if (disposed || !wanted || !page || warm || failed.current === page.key)
      return;
    const pending = page;
    timer = setTimeout(() => {
      timer = undefined;
      if (disposed || !wanted || page !== pending || warm) return;
      warm = prepare(pending);
    }, ELEMENT_PREPARE_DELAY_MS);
  };

  /** The prepared page for `key`, when one is loaded or loading for it right now. */
  const preparedFor = async (
    key: string,
  ): Promise<{ warm: Warm; prepared: PreparedBrowserCapture } | null> => {
    const entry = warm;
    // One still waiting for its turn would make the click wait for other work too.
    if (!entry || entry.key !== key || !entry.started) return null;
    const prepared = await entry.prepared;
    return prepared && warm === entry ? { warm: entry, prepared } : null;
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
    return host.capturePage(request);
  };

  return {
    observe(next, nextWanted) {
      if (disposed) return;
      if (next?.key !== page?.key) {
        closeWarm();
        if (picksKey.current !== next?.key) scope.clear();
      }
      page = next;
      // Turning the picker on again tries a page whose preparation failed once more.
      if (!wanted && nextWanted) failed.current = null;
      wanted = nextWanted && !!next;
      if (!wanted) {
        clearTimeout(timer);
        timer = undefined;
        closeWarm();
      } else schedule();
    },
    async capture(target, request) {
      if (disposed) return host.capturePage(request);
      const pick = `${request.rootPath ?? ''}\n${request.rootTag ?? ''}`;
      if (picksKey.current === target.key) {
        const kept = picks.get(pick);
        if (kept) return kept;
      }
      const token = scope.capture();
      const result = await captureFrom(target, request);
      if (
        result.ok &&
        scope.isCurrent(token) &&
        page?.key === target.key &&
        capturedPayloadBytes(result) <= MAX_KEPT_CAPTURE_BYTES
      ) {
        if (picksKey.current !== target.key) {
          picks.clear();
          picksKey.current = target.key;
        }
        picks.set(pick, result);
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
