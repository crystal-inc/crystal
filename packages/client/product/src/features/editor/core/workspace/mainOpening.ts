import type { ViewportState } from '@repo/engine/geometry';
import {
  decodeCanvasViewSnapshot,
  type CanvasViewSnapshot,
} from './canvasViewSnapshot';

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
 * Where Main opens a file: its FIRST page (which page was shown last is not
 * carried over), through the camera this device last showed that page with,
 * restoring the saved view (camera and selection) when it is of that page.
 * The canvas, the tab strip, the loading picture and the picture's save all
 * open by it. `firstPageId` names the first page a user works on
 * (`getUserPages`).
 */
export function resolveMainOpening(input: {
  readonly workspaceId: string;
  readonly key: string;
  readonly legacyKey?: string;
  readonly savedView: (key: string) => unknown;
  readonly firstPageId: string | undefined;
}): MainOpening {
  const saved = readMainView(input);
  const pageId = input.firstPageId;
  return {
    pageId,
    restoring: saved && saved.pageId === pageId ? saved : undefined,
    cameras: mainViewCameras(saved),
  };
}
