import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { validateSourceIR, type SourceImportIR } from '@repo/engine/import';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import type { CaptureTarget } from '@repo/web-capture/bridge/protocol';
import type { BrowserSession, BrowserState } from '@/platform/BrowserHost';
import { resolveAvailableFontFamily } from '@/features/editor/core/fonts/resolveFontFamily';

export type BrowserCaptureOutcome =
  | {
      ok: true;
      ir: SourceImportIR;
      name: string;
      warnings: readonly string[];
      unresolvedAssets: number;
    }
  | { ok: false; message: string; clearSelection: boolean };

const FAILED = 'This page could not be captured.';
const UNAVAILABLE = 'Capturing is not available in this browser.';
const FALLBACK_NAME = 'Web page';

/** Capture what the user sees, then normalize it into the shared source-import IR. */
export async function captureFromBrowser(
  session: Pick<BrowserSession, 'capture' | 'getSnapshot'>,
  target: CaptureTarget,
): Promise<BrowserCaptureOutcome> {
  if (!session.capture)
    return { ok: false, message: UNAVAILABLE, clearSelection: false };
  const state = session.getSnapshot();
  const result = await session.capture(target, state.documentId);
  if (!result.ok)
    return {
      ok: false,
      message: result.message,
      clearSelection: result.error === 'element-detached',
    };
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
    unresolvedAssets: result.unresolvedAssets,
  };
}

/** The picked element's name for a selection; the page title, else its host, for a page. */
function captureName(state: BrowserState, target: CaptureTarget): string {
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
