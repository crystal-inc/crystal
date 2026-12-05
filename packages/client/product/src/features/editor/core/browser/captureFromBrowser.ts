import type { SourceImportIR } from '@repo/engine/import';
import { prepareBackgroundTasks } from '@/shared/background/runBackgroundTask';
import type { CaptureTarget } from '@repo/web-capture/bridge/protocol';
import type {
  BrowserCaptureRequest,
  BrowserCaptureResult,
  BrowserHost,
  BrowserState,
} from '@/platform/BrowserHost';
import { LANDING_WRITE_SLICES } from '@/features/editor/core/operations/landing/landingWriteSlices';
import { convertCapturedPageInBackground } from '@/features/web-import';
import { capturePixelRatio } from '@/shared/web-capture/capturePixelRatio';
import { INSERT_PAGE_VIEWPORT } from '@/shared/web-capture/pageCaptureViewport';

export type BrowserCaptureOutcome =
  | {
      ok: true;
      ir: SourceImportIR;
      name: string;
      warnings: readonly string[];
    }
  | { ok: false; message: string; notFound?: true };

type CaptureState = Pick<BrowserState, 'url' | 'title' | 'selection'>;

const FAILED = 'This page could not be captured.';
const UNAVAILABLE = 'Capturing is not available in this browser.';
const NO_PAGE = 'Open a page first.';
const NO_SELECTION = 'Select an element first.';
const FALLBACK_NAME = 'Web page';

/**
 * Capture a fresh, hidden load of the browser's page — the whole page at
 * `INSERT_PAGE_VIEWPORT`, or the picked element at the pane's own size, so the
 * element lays out as the user saw it — then normalize it into the shared
 * source-import IR in the background, its text bodies rebuilt here in
 * frame-sized slices. The visible session is never touched. `signal` ends it
 * early, rejecting with its reason.
 */
export async function captureFromBrowser(
  host: Pick<BrowserHost, 'capturePage'>,
  state: CaptureState,
  target: CaptureTarget,
  pane: { width: number; height: number; pixelRatio: number },
  options: {
    readonly signal?: AbortSignal;
    /** The first element this CSS selector matches, laid out at the pane's size. */
    readonly selector?: string;
  } = {},
): Promise<BrowserCaptureOutcome> {
  const { signal, selector } = options;
  // The worker loads while the page is captured.
  prepareBackgroundTasks();
  if (!host.capturePage) return { ok: false, message: UNAVAILABLE };
  const request =
    selector === undefined
      ? browserCaptureRequest(state, target, pane)
      : state.url
        ? {
            ok: true as const,
            request: {
              url: state.url,
              viewport: browserCaptureViewport('selection', pane),
              rootSelector: selector,
            },
          }
        : { ok: false as const, message: NO_PAGE };
  if (!request.ok) return request;
  const result = await host.capturePage(
    signal ? { ...request.request, signal } : request.request,
  );
  signal?.throwIfAborted();
  // The selection stays even when a fresh load lacks the element: it is still
  // on the live page, so clearing it would discard what the user picked.
  if (!result.ok)
    return {
      ok: false,
      message: result.message,
      ...(selector !== undefined && result.error === 'root-not-found'
        ? { notFound: true as const }
        : {}),
    };
  return decodeBrowserCapture(result, captureName(state, target), signal);
}

/** Lower an already captured browser view to editable nodes with its assets. */
export async function decodeBrowserCapture(
  result: Extract<BrowserCaptureResult, { ok: true }>,
  name: string,
  signal?: AbortSignal,
): Promise<BrowserCaptureOutcome> {
  const converted = await convertCapturedPageInBackground(
    {
      source: {
        kind: 'device-capture',
        layerTree: result.layerTree,
        warnings: result.warnings,
      },
      rootName: name,
      validate: true,
    },
    { slices: LANDING_WRITE_SLICES, ...(signal ? { signal } : {}) },
  );
  signal?.throwIfAborted();
  if (!converted.ok) return { ok: false, message: FAILED };
  const { ir } = converted;
  return {
    ok: true,
    ir,
    name,
    warnings: ir.warnings.map((warning) => warning.reason),
  };
}

/**
 * The fresh load `captureFromBrowser` asks the host for: the whole page at
 * `INSERT_PAGE_VIEWPORT`, or the picked element at the pane's size, both at the
 * capture density for the pane's display. Work started ahead of a click asks
 * through this too, so what it captures is exactly what the click would ask for.
 */
export function browserCaptureRequest(
  state: Pick<BrowserState, 'url' | 'selection'>,
  target: CaptureTarget,
  pane: { width: number; height: number; pixelRatio: number },
):
  | { ok: true; request: BrowserCaptureRequest }
  | { ok: false; message: string } {
  if (!state.url) return { ok: false, message: NO_PAGE };
  const selection = target === 'selection' ? state.selection : null;
  if (target === 'selection' && !selection)
    return { ok: false, message: NO_SELECTION };
  return {
    ok: true,
    request: {
      url: state.url,
      viewport: browserCaptureViewport(target, pane),
      ...(selection
        ? { rootPath: selection.path, rootTag: selection.tag }
        : {}),
    },
  };
}

/** The viewport a capture of `target` loads its page at, for a pane of `pane`'s size and density. */
export function browserCaptureViewport(
  target: CaptureTarget,
  pane: { width: number; height: number; pixelRatio: number },
): BrowserCaptureRequest['viewport'] {
  // The dashboard's import density, so one page comes back at one resolution either way.
  const pixelRatio = capturePixelRatio(pane.pixelRatio);
  return target === 'selection'
    ? { width: pane.width, height: pane.height, pixelRatio }
    : { ...INSERT_PAGE_VIEWPORT, pixelRatio };
}

/** The picked element's name for a selection; the page title, else its host, for a page. */
function captureName(state: CaptureState, target: CaptureTarget): string {
  if (target === 'selection' && state.selection) return state.selection.name;
  if (state.title) return state.title;
  if (!state.url) return FALLBACK_NAME;
  try {
    return new URL(state.url).host || FALLBACK_NAME;
  } catch {
    return FALLBACK_NAME;
  }
}
