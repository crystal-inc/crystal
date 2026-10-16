import type {
  BrowserCaptureRequest,
  BrowserCaptureResult,
  BrowserHost,
  BrowserSession,
  BrowserState,
} from '@/platform/BrowserHost';
import { backgroundCaptureLane } from './backgroundCaptureLane';
import {
  browserCaptureRequest,
  browserCaptureViewport,
} from './captureFromBrowser';
import {
  createElementCaptureWarmup,
  type ElementCapturePage,
} from './elementCaptureWarmup';
import {
  createPageCapturePrewarm,
  type PageCaptureTarget,
} from './pageCapturePrewarm';

/** The browser pane as the editor lays it out: its size in CSS px, its display's density. */
export interface BrowserPaneView {
  readonly width: number;
  readonly height: number;
  readonly pixelRatio: number;
  /** The pane is on screen: laid out, with an area. An overlay above it does not hide it. */
  readonly shown: boolean;
}

/**
 * A browser tab's captures, answered ahead of time where it can: `capturePage` takes exactly the
 * request `captureFromBrowser` makes, and answers it from work begun before the click when that
 * work captured the same page — the same document, address, viewport and density — and from a
 * fresh hidden load otherwise. Either way the answer is the fresh load's.
 */
export interface BrowserCaptureSource extends Required<
  Pick<BrowserHost, 'capturePage'>
> {
  /** The pane changed size, density or whether it is on screen. */
  setView(view: BrowserPaneView): void;
  /** Stops listening, cancels background work and drops what it captured. Terminal. */
  dispose(): void;
}

/**
 * Background work for one tab, while it is shown:
 * - a loaded page is captured whole for Insert page (`pageCapturePrewarm`);
 * - while the picker is on, the page is loaded at the pane's size and prepared once, so each
 *   picked element costs its own capture alone (`elementCaptureWarmup`).
 *
 * `null` for a host that captures nothing ahead of a click: one without hidden capture or a
 * prepared page, or with no session to spare beside the one a click needs.
 */
export function createBrowserCaptureSource(
  host: Pick<
    BrowserHost,
    'capturePage' | 'prepareCapture' | 'maxCaptureSessions'
  >,
  session: Pick<BrowserSession, 'getSnapshot' | 'subscribe'>,
): BrowserCaptureSource | null {
  const { capturePage, prepareCapture } = host;
  if (!capturePage || !prepareCapture || (host.maxCaptureSessions ?? 1) < 2)
    return null;
  const capturer = {
    capturePage: (request: BrowserCaptureRequest) => capturePage(request),
    prepareCapture: (
      request: Parameters<NonNullable<BrowserHost['prepareCapture']>>[0],
    ) => prepareCapture(request),
  };
  const lane = backgroundCaptureLane(host);
  const pages = createPageCapturePrewarm(capturer, lane);
  const elements = createElementCaptureWarmup(capturer, lane);
  let view: BrowserPaneView | null = null;

  const observe = () => {
    const state = session.getSnapshot();
    const shown = view?.shown ?? false;
    pages.observe(pageTarget(state, view), shown);
    const page = view ? elementPage(state, view) : null;
    elements.observe(page, shown && state.picking && !state.loading);
  };
  const unsubscribe = session.subscribe(observe);
  observe();

  return {
    capturePage(request): Promise<BrowserCaptureResult> {
      const { documentId } = session.getSnapshot();
      if (request.rootPath === undefined)
        return pages.capture({ key: pageKey(documentId, request), request });
      return elements.capture(
        {
          key: pageKey(documentId, request),
          url: request.url,
          viewport: request.viewport,
        },
        request,
      );
    },
    setView(next) {
      view = next;
      observe();
    },
    dispose() {
      unsubscribe();
      pages.dispose();
      elements.dispose();
    },
  };
}

/** What a capture of `request` in document `documentId` is of, as one comparable key. */
function pageKey(
  documentId: number,
  { url, viewport }: Pick<BrowserCaptureRequest, 'url' | 'viewport'>,
): string {
  return `${documentId}\n${url}\n${viewport.width}x${viewport.height}@${viewport.pixelRatio}`;
}

/** Insert page's capture of what the tab shows — only a page that has loaded without error. */
function pageTarget(
  state: BrowserState,
  view: BrowserPaneView | null,
): PageCaptureTarget | null {
  if (!view || state.loading || state.error) return null;
  const built = browserCaptureRequest(state, 'page', view);
  return built.ok
    ? { key: pageKey(state.documentId, built.request), request: built.request }
    : null;
}

/** The page the picker's elements are captured from: the tab's page, at the pane's size. */
function elementPage(
  state: BrowserState,
  view: BrowserPaneView,
): ElementCapturePage | null {
  if (!state.url || state.error) return null;
  const viewport = browserCaptureViewport('selection', view);
  return {
    key: pageKey(state.documentId, { url: state.url, viewport }),
    url: state.url,
    viewport,
  };
}
