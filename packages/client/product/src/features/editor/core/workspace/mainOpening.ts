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

/** Main's saved view of a file on this device, under its key or legacy key. */
function readMainView(input: {
  readonly workspaceId: string;
  readonly key: string;
  readonly legacyKey?: string;
  readonly savedView: (key: string) => unknown;
}): CanvasViewSnapshot | undefined {
  return decodeCanvasViewSnapshot(
    input.savedView(input.key) ??
      (input.legacyKey ? input.savedView(input.legacyKey) : undefined),
    input.workspaceId,
  );
}

/** Every page's last camera in Main's saved view, its own page included. */
function mainViewCameras(
  saved: CanvasViewSnapshot | undefined,
): Readonly<Record<string, ViewportState>> {
  return saved ? { ...saved.pageCameras, [saved.pageId]: saved.camera } : {};
}

/**
 * The one rule for which page Main opens a file on: its FIRST page. Which
 * page was shown last is not carried over. The exceptions keep a view the
 * user arranged in place: a Space (split) opens on the page it shows beside,
 * and behind a browser tab Main keeps the page it holds (`undefined` when it
 * holds none). The canvas, the tab strip and the loading picture all open by
 * it.
 */
export function mainOpeningPageId(input: {
  readonly key: string;
  readonly tabs: EditorTabsSnapshot | undefined;
  readonly firstPageId: string | undefined;
  readonly hasPage: (pageId: string) => boolean;
  readonly currentPageId: string | null;
}): string | undefined {
  const tabs = input.tabs;
  const active = tabs?.tabs.find((tab) => tab.id === tabs.activeTabId)
    ?.resource;
  if (active?.kind === 'browser') return input.currentPageId ?? undefined;
  if (
    active?.kind === 'split' &&
    active.primary.kind === 'canvas' &&
    editorTabWorkspaceKey(active.primary) === input.key &&
    input.hasPage(active.primary.pageId)
  )
    return active.primary.pageId;
  return input.firstPageId;
}

/**
 * Where Main opens a file: the page `mainOpeningPageId` names, through the
 * camera this device last showed that page with, restoring the saved view
 * (camera and selection) when it is of that page.
 */
export function resolveMainOpening(input: {
  readonly workspaceId: string;
  readonly key: string;
  readonly legacyKey?: string;
  readonly savedView: (key: string) => unknown;
  readonly tabs: EditorTabsSnapshot | undefined;
  readonly firstPageId: string | undefined;
  readonly hasPage: (pageId: string) => boolean;
  readonly currentPageId: string | null;
}): MainOpening {
  const saved = readMainView(input);
  const pageId = mainOpeningPageId(input);
  return {
    pageId,
    restoring: saved && saved.pageId === pageId ? saved : undefined,
    cameras: mainViewCameras(saved),
  };
}
