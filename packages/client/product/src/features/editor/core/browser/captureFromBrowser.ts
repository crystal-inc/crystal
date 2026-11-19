import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { validateSourceIR, type SourceImportIR } from '@repo/engine/import';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import type { CaptureTarget } from '@repo/web-capture/bridge/protocol';
import type {
  BrowserCaptureRequest,
  BrowserCaptureResult,
  BrowserHost,
  BrowserState,
} from '@/platform/BrowserHost';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';
import { capturePixelRatio } from '@/shared/web-capture/capturePixelRatio';

export type BrowserCaptureOutcome =
  | {
      ok: true;
      ir: SourceImportIR;
      name: string;
      warnings: readonly string[];
    }
  | { ok: false; message: string };

/** The viewport a whole page is loaded at for Insert page, whatever the pane's size. */
export const INSERT_PAGE_VIEWPORT = { width: 1440, height: 900 } as const;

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
 * source-import IR. The visible session is never touched.
 */
export async function captureFromBrowser(
  host: Pick<BrowserHost, 'capturePage'>,
  state: CaptureState,
  target: CaptureTarget,
  pane: { width: number; height: number; pixelRatio: number },
): Promise<BrowserCaptureOutcome> {
  if (!host.capturePage) return { ok: false, message: UNAVAILABLE };
  const request = browserCaptureRequest(state, target, pane);
  if (!request.ok) return request;
  const result = await host.capturePage(request.request);
  // The selection stays even when a fresh load lacks the element: it is still
  // on the live page, so clearing it would discard what the user picked.
  if (!result.ok) return { ok: false, message: result.message };
  return decodeBrowserCapture(result, captureName(state, target));
}

/** Lower an already captured browser view to editable nodes with its assets. */
export async function decodeBrowserCapture(
  result: Extract<BrowserCaptureResult, { ok: true }>,
  name: string,
): Promise<BrowserCaptureOutcome> {
  const tree = WebImportLayerTreeSchema.safeParse(result.layerTree);
  if (!tree.success) return { ok: false, message: FAILED };
  const converted = await convertWebLayersToSourceIR(tree.data, {
    resolveFontFamily: resolveAvailableFontFamily,
  });
  const ir = renameRoot(converted, name);
  if (!validateSourceIR(ir).ok) return { ok: false, message: FAILED };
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

/** Declared website roots take the capture name; editable component libraries keep theirs. */
function renameRoot(ir: SourceImportIR, name: string): SourceImportIR {
  const page = ir.pages[0];
  if (!page) return ir;
  const roots = new Set(page.rootIds);
  return {
    ...ir,
    pages: [
      {
        ...page,
        nodes: page.nodes.map((node) =>
          roots.has(node.id) ? { ...node, name } : node,
        ),
      },
      ...ir.pages.slice(1),
    ],
  };
}
