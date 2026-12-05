import type { CaptureTarget } from '@repo/web-capture/bridge/protocol';
import type { BrowserHost, BrowserState } from '@/platform/BrowserHost';
import { findScenePage } from '@/features/editor/core/engine/scenePage';
import { insertCapturedLayers } from '@/features/editor/core/operations/insertCapturedLayers';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { isWorkspaceEditable } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { captureFromBrowser } from './captureFromBrowser';

/** A page to place: what the browser shows (or an address) and who captures it. */
export interface BrowserPageToPlace {
  readonly state: Pick<BrowserState, 'url' | 'title' | 'selection'>;
  /** The tab's capture source, answering from its prewarmed capture, or the host itself. */
  readonly capturer: Pick<BrowserHost, 'capturePage'>;
}

export interface BrowserPagePlacement {
  readonly name: string;
  readonly pageId: string;
  readonly rootIds: readonly string[];
}

/**
 * Place a web page on `canvas`'s current page exactly as the Browser's Insert page does: a fresh
 * hidden capture (or the tab's kept one), converted in the background, landed behind a held frame
 * and revealed at once as one undo step. Resolves once it shows; `signal` gives the place up.
 * Refusals are `code: message` errors, like the browser tool's.
 */
export async function placeBrowserPageOnCanvas(
  canvas: () => CanvasSession | null,
  page: BrowserPageToPlace,
  target: CaptureTarget,
  pane: { width: number; height: number; pixelRatio: number },
  signal?: AbortSignal,
  selector?: string,
): Promise<BrowserPagePlacement> {
  signal?.throwIfAborted();
  destination(canvas);
  if (!page.capturer.capturePage)
    throw new Error('capture-unavailable: this browser cannot capture pages');
  const out = await captureFromBrowser(page.capturer, page.state, target, pane, {
    ...(signal ? { signal } : {}),
    ...(selector !== undefined ? { selector } : {}),
  });
  if (!out.ok)
    throw new Error(
      `${selector !== undefined && out.notFound ? 'element-not-found' : 'capture-failed'}: ${out.message}`,
    );
  const { session, pageId } = destination(canvas);
  const rootIds = await insertCapturedLayers(session, out.ir, {
    ...(signal ? { signal } : {}),
  });
  if (rootIds.length === 0)
    throw new Error(
      'placement-abandoned: the page was removed from the canvas before it landed',
    );
  return { name: out.name, pageId, rootIds };
}

function destination(canvas: () => CanvasSession | null) {
  const session = canvas();
  const graph =
    session?.binding.isCurrent() && isWorkspaceEditable(session.document)
      ? session.binding.state.scene.getState().graph
      : null;
  const pageId = graph && findScenePage(session!.document, graph)?.id;
  if (!session || !pageId)
    throw new Error(
      'canvas-unavailable: open an editable canvas page in this workspace',
    );
  return { session, pageId };
}
