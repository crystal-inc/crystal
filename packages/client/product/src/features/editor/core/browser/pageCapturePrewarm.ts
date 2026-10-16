import { createCacheScope } from '@repo/shared';
import type {
  BrowserCaptureRequest,
  BrowserCaptureResult,
  BrowserHost,
} from '@/platform/BrowserHost';
import type { BackgroundCaptureLane } from './backgroundCaptureLane';
import {
  capturedPayloadBytes,
  MAX_KEPT_CAPTURE_BYTES,
} from './capturedPayload';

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
   * The page the browser now shows (`null`: none that can be captured — no page, an error page,
   * or a document still loading), and whether background work may start for it — false while
   * the browser cannot be seen. A different key drops what was captured for the last one.
   */
  observe(target: PageCaptureTarget | null, canStart: boolean): void;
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

/**
 * Captures the page a browser tab shows ahead of Insert page, so the click costs only turning the
 * result into layers.
 *
 * Cache contract — owner: one browser tab (`useBrowserCaptureActions`); validity: one
 * `PageCaptureTarget.key` (document, address, viewport, density), dropped the moment the tab
 * shows another one, and on `dispose`; capacity: one page, kept only while its data is within
 * `MAX_KEPT_CAPTURE_BYTES`. A capture is started once the target has been stable for
 * `PAGE_PREWARM_DELAY_MS` and the tab can be seen, through the host's background lane; one that
 * finishes after its key was dropped is discarded.
 */
export function createPageCapturePrewarm(
  host: Required<Pick<BrowserHost, 'capturePage'>>,
  lane: BackgroundCaptureLane,
): PageCapturePrewarm {
  const scope = createCacheScope();
  /** The page captured, or being captured, for the current key. */
  const current = scope.slot<Entry | null>(null);
  /** The key whose background capture failed: it is not tried again in the background. */
  const failed = scope.slot<string | null>(null);
  let target: PageCaptureTarget | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  /** Drops the entry, cancelling its capture unless someone waits for it. */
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
    const result = (async (): Promise<BrowserCaptureResult> => {
      let lease: Awaited<ReturnType<BackgroundCaptureLane['acquire']>> = null;
      if (background) {
        lease = await lane.acquire('page', controller.signal);
        state.queued = false;
        if (!lease)
          return {
            ok: false,
            error: 'cancelled',
            message: 'The capture was cancelled.',
          };
      }
      try {
        return await host.capturePage({
          ...captureTarget.request,
          signal: controller.signal,
        });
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
      if (outcome.ok && capturedPayloadBytes(outcome) <= MAX_KEPT_CAPTURE_BYTES)
        return;
      current.current = null;
      if (!outcome.ok && background) failed.current = entry.key;
    });
    return entry;
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = undefined;
    if (disposed || !target) return;
    const pending = target;
    if (current.current?.key === pending.key || failed.current === pending.key)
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
    const entry = current.current;
    // Captured, or loading, ahead of time: the click waits for that load and nothing else. One
    // still waiting its turn behind other background work would make the click wait for that
    // work too, so it is given up for a capture of the click's own.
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
    observe(next, canStart) {
      if (disposed) return;
      if (target?.key !== next?.key) {
        // Another document, address or density: what was captured is for a page no longer shown.
        if (current.current && current.current.key !== next?.key) drop();
        if (failed.current !== next?.key) failed.current = null;
      }
      target = next;
      if (canStart) schedule();
      else {
        clearTimeout(timer);
        timer = undefined;
      }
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
