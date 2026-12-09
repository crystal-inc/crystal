import type { ViewportState } from '@repo/engine/geometry';
import {
  decodeCanvasViewSnapshot,
  type CanvasViewSnapshot,
} from './canvasViewSnapshot';
import {
  editorTabWorkspaceKey,
  type EditorTabsSnapshot,
} from '../editor-tabs/editorTabs';

/** Where Main opens a file: the page it shows first and what it restores. */
export interface MainOpening {
  /**
   * The page Main shows first, or `undefined` when nothing names one: the
   * canvas then keeps the page it already holds.
   */
  readonly pageId: string | undefined;
  /** The saved view restored as it was (its camera and selection), if any. */
  readonly restoring: CanvasViewSnapshot | undefined;
  /** Every page's last camera on this device, the saved view's page included. */
  readonly cameras: Readonly<Record<string, ViewportState>>;
}

/**
 * The one rule for where Main opens a file, read from what this device kept
 * (the editor space's saved view of the file and the active tab). The canvas
 * opens through it, and the loading preview shows the same page through the
 * same camera, so the picture stands where the canvas will.
 *
 * A page the active tab names wins; otherwise the saved view's page opens.
 * While a browser is the active tab, the saved view is restored only for the
 * page Main already shows (`currentPageId`).
 */
export function resolveMainOpening(input: {
  readonly workspaceId: string;
  readonly key: string;
  readonly legacyKey?: string;
  readonly savedView: (key: string) => unknown;
  readonly tabs: EditorTabsSnapshot | undefined;
  /** Whether the document has the page; before it loads, assume it does. */
  readonly hasPage: (pageId: string) => boolean;
  readonly currentPageId: string | null;
}): MainOpening {
  const saved = decodeCanvasViewSnapshot(
    input.savedView(input.key) ??
      (input.legacyKey ? input.savedView(input.legacyKey) : undefined),
    input.workspaceId,
  );
  const tabs = input.tabs;
  const active = tabs?.tabs.find((tab) => tab.id === tabs.activeTabId)
    ?.resource;
  const requestedPage =
    active?.kind === 'canvas' &&
    editorTabWorkspaceKey(active) === input.key &&
    input.hasPage(active.pageId)
      ? active.pageId
      : undefined;
  const browser = active?.kind === 'browser';
  const shownPage = requestedPage ?? input.currentPageId ?? undefined;
  const restoring =
    saved &&
    input.hasPage(saved.pageId) &&
    (!requestedPage || requestedPage === saved.pageId) &&
    (!browser || shownPage === saved.pageId)
      ? saved
      : undefined;
  return {
    pageId: restoring && !browser ? restoring.pageId : shownPage,
    restoring,
    cameras: saved
      ? { ...saved.pageCameras, [saved.pageId]: saved.camera }
      : {},
  };
}

/** The camera Main opens `opening`'s page through, when this device kept one. */
export function mainOpeningCamera(
  opening: MainOpening,
): ViewportState | undefined {
  return opening.pageId === undefined
    ? undefined
    : opening.cameras[opening.pageId];
}
