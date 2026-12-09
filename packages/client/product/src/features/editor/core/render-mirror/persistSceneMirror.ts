import type { SceneMirrorRecorder } from '@repo/renderer/render-core/mirror';
import type { SceneMirrorFrame, SceneMirrorStore } from './sceneMirrorStore';
import type { WorkspaceRef } from '@repo/workspace';
import { workspaceViewIdentity } from '../workspace/workspaceViewIdentity';

/** Quiet time after the last recorded change before the picture is kept. */
export const SCENE_MIRROR_SAVE_DELAY_MS = 4000;

/**
 * Keep the picture a canvas shows of `workspaceId` in `store`, once it has
 * stopped changing. A picture is kept only while nothing transient is on the
 * canvas (`isSettled`): a gesture's preview is not the file. The last change
 * is kept when the canvas goes away, unless it was mid-gesture. Only the
 * page the file opens on is kept: a picture of any other page would never be
 * shown, and would replace one that can be.
 */
export function persistSceneMirror(input: {
  readonly recorder: SceneMirrorRecorder;
  readonly store: SceneMirrorStore;
  readonly workspaceId: string;
  readonly reference?: WorkspaceRef;
  readonly pageId: () => string | null;
  /**
   * The page a file opens on (`mainOpeningPageId`), and whether it is the
   * file's first page: the only page whose picture is kept, since it is the
   * only one opening can show.
   */
  readonly openingPage: () =>
    | { readonly id: string; readonly first: boolean }
    | undefined;
  /** The canvas's box in the window; `null` while it is not laid out. */
  readonly frame: () => SceneMirrorFrame | null;
  readonly isSettled: () => boolean;
  readonly now?: () => number;
  readonly delayMs?: number;
}): () => void {
  const delay = input.delayMs ?? SCENE_MIRROR_SAVE_DELAY_MS;
  const key = workspaceViewIdentity(input.workspaceId, input.reference).key;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const save = (): void => {
    timer = null;
    const pageId = input.pageId();
    const opening = input.openingPage();
    const recording = input.recorder.snapshot();
    const frame = input.frame();
    if (
      pageId === null ||
      opening === undefined ||
      pageId !== opening.id ||
      recording === null ||
      frame === null
    )
      return;
    void input.store.write({
      workspaceId: key,
      pageId,
      firstPage: opening.first,
      savedAt: (input.now ?? Date.now)(),
      recording,
      frame,
    });
  };
  const attempt = (): void => {
    timer = null;
    if (disposed) return;
    if (!input.isSettled()) {
      schedule();
      return;
    }
    save();
  };
  const schedule = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(attempt, delay);
  };
  const unsubscribe = input.recorder.subscribe(schedule);
  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    if (timer !== null) {
      clearTimeout(timer);
      if (input.isSettled()) save();
    }
  };
}
