import type { CaptureTarget } from '@repo/web-capture/bridge/protocol';
import type { BrowserHost, BrowserState } from '@/platform/BrowserHost';
import type { WorkspaceDoc } from '@repo/workspace';
import { placeCapturedLayers } from '@/features/editor/core/operations/placeCapturedLayers';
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

/** The document a page is placed into, and the page its user is on when the request names none. */
export interface BrowserPlacementDocument {
  readonly doc: WorkspaceDoc;
  /** The page the user is on, when the editor shows this document. */
  activePageId(): string | null;
}

/**
 * Place a web page on a page of `target.doc` exactly as the Browser's Insert page does: a fresh
 * hidden capture (or the tab's kept one), converted in the background, landed behind a held frame
 * and revealed at once as one undo step. `pageId` names the page; without it the page the user is
 * on. Nobody's view changes: a page the canvas does not show receives the content hidden until it
 * is shown. Resolves once it has landed; `signal` gives the place up. Refusals are
 * `code: message` errors, like the browser tool's.
 */
export async function placeBrowserPageOnCanvas(
  target: () => BrowserPlacementDocument | null,
  page: BrowserPageToPlace,
  capture: {
    readonly target: CaptureTarget;
    readonly pane: { width: number; height: number; pixelRatio: number };
    readonly selector?: string;
  },
  options: { readonly pageId?: string; readonly signal?: AbortSignal } = {},
): Promise<BrowserPagePlacement> {
  const { signal } = options;
  signal?.throwIfAborted();
  destination(target, options.pageId);
  if (!page.capturer.capturePage)
    throw new Error('capture-unavailable: this browser cannot capture pages');
  const out = await captureFromBrowser(
    page.capturer,
    page.state,
    capture.target,
    capture.pane,
    {
      ...(signal ? { signal } : {}),
      ...(capture.selector !== undefined ? { selector: capture.selector } : {}),
    },
  );
  if (!out.ok)
    throw new Error(
      `${capture.selector !== undefined && out.notFound ? 'element-not-found' : 'capture-failed'}: ${out.message}`,
    );
  // The page is resolved again: the document may have changed while the page was captured.
  const { doc, pageId } = destination(target, options.pageId);
  const rootIds = await placeCapturedLayers({ doc, pageId }, out.ir, {
    ...(signal ? { signal } : {}),
  });
  if (rootIds.length === 0)
    throw new Error(
      'placement-abandoned: the page was removed from the canvas before it landed',
    );
  return { name: out.name, pageId, rootIds };
}

function destination(
  target: () => BrowserPlacementDocument | null,
  requested: string | undefined,
): { doc: WorkspaceDoc; pageId: string } {
  const placement = target();
  if (!placement || !isWorkspaceEditable(placement.doc))
    throw new Error(
      'canvas-unavailable: this workspace has no editable canvas page',
    );
  const { doc } = placement;
  const pages = doc.getUserPages();
  if (requested !== undefined) {
    if (!pages.some((entry) => entry.id === requested))
      throw new Error(
        `missing-page: page ${requested} does not exist. Pages: ${pages
          .slice(0, 20)
          .map((entry) => `${entry.name} (${entry.id})`)
          .join(', ')}`,
      );
    return { doc, pageId: requested };
  }
  const active = placement.activePageId();
  const pageId =
    (active && pages.some((entry) => entry.id === active) ? active : null) ??
    pages[0]?.id;
  if (!pageId)
    throw new Error('canvas-unavailable: this workspace has no canvas page');
  return { doc, pageId };
}
