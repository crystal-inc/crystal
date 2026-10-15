import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { validateSourceIR, type SourceImportIR } from '@repo/engine/import';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import type { CaptureTarget } from '@repo/web-capture/bridge/protocol';
import type { BrowserHost, BrowserState } from '@/platform/BrowserHost';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';

export type BrowserCaptureOutcome =
  | {
      ok: true;
      ir: SourceImportIR;
      name: string;
      warnings: readonly string[];
    }
  | { ok: false; message: string; clearSelection: boolean };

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
  if (!host.capturePage)
    return { ok: false, message: UNAVAILABLE, clearSelection: false };
  if (!state.url) return { ok: false, message: NO_PAGE, clearSelection: false };
  const selection = target === 'selection' ? state.selection : null;
  if (target === 'selection' && !selection)
    return { ok: false, message: NO_SELECTION, clearSelection: false };
  const result = await host.capturePage({
    url: state.url,
    viewport: selection
      ? pane
      : { ...INSERT_PAGE_VIEWPORT, pixelRatio: pane.pixelRatio },
    rootPath: selection?.path,
  });
  // The selection stays even when a fresh load lacks the element: it is still
  // on the live page, so clearing it would discard what the user picked.
  if (!result.ok)
    return { ok: false, message: result.message, clearSelection: false };
  const tree = WebImportLayerTreeSchema.safeParse(result.layerTree);
  if (!tree.success)
    return { ok: false, message: FAILED, clearSelection: false };
  const name = captureName(state, target);
  const converted = await convertWebLayersToSourceIR(tree.data, {
    resolveFontFamily: resolveAvailableFontFamily,
  });
  const ir = renameRoot(converted, name);
  if (!validateSourceIR(ir).ok)
    return { ok: false, message: FAILED, clearSelection: false };
  return {
    ok: true,
    ir,
    name,
    warnings: ir.warnings.map((warning) => warning.reason),
  };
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

/** A web capture has exactly one page root; it takes the capture's name. */
function renameRoot(ir: SourceImportIR, name: string): SourceImportIR {
  const page = ir.pages[0];
  if (!page) return ir;
  return {
    ...ir,
    pages: [
      {
        ...page,
        nodes: page.nodes.map((node) =>
          node.parentId === null ? { ...node, name } : node,
        ),
      },
      ...ir.pages.slice(1),
    ],
  };
}
