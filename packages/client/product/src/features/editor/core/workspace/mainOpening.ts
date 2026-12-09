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
export function readMainView(input: {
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
export function mainViewCameras(
  saved: CanvasViewSnapshot | undefined,
): Readonly<Record<string, ViewportState>> {
  return saved ? { ...saved.pageCameras, [saved.pageId]: saved.camera } : {};
}

/**
 * The one rule for where Main opens a file: on its FIRST page, through the
 * camera this device last showed that page with. Which page was shown last
 * is not carried over. The exceptions keep a view the user arranged in
 * place: a Space (split) opens on the page it shows beside, and behind a
 * browser tab Main keeps the page it holds.
 *
 * The canvas opens through it; the loading picture is kept only of the first
 * page, so it shows where the canvas will (`persistSceneMirror`).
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
  const tabs = input.tabs;
  const active = tabs?.tabs.find((tab) => tab.id === tabs.activeTabId)
    ?.resource;
  const split =
    active?.kind === 'split' &&
    active.primary.kind === 'canvas' &&
    editorTabWorkspaceKey(active.primary) === input.key &&
    input.hasPage(active.primary.pageId)
      ? active.primary.pageId
      : undefined;
  const pageId =
    active?.kind === 'browser'
      ? (input.currentPageId ?? undefined)
      : (split ?? input.firstPageId);
  return {
    pageId,
    restoring: saved && saved.pageId === pageId ? saved : undefined,
    cameras: mainViewCameras(saved),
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
