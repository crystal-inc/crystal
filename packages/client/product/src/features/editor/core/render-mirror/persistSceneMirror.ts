import type { SceneMirrorRecorder } from '@repo/renderer/render-core/mirror';
import type { SceneMirrorFrame, SceneMirrorStore } from './sceneMirrorStore';
import type { WorkspaceRef } from '@repo/workspace';
import { workspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import { EDITOR_SPACE_CHECKPOINT_DELAY_MS } from '../editor-space/editorSpacePersistence';

/** Quiet time after the last recorded change before the picture is kept. */
export const SCENE_MIRROR_SAVE_DELAY_MS = 4000;

/**
 * Keep the picture a canvas shows of `workspaceId` in `store`, once it has
 * stopped changing. A picture is kept only while nothing transient is on the
 * canvas (`isSettled`): a gesture's preview is not the file. The last change
 * is kept when the canvas goes away, unless it was mid-gesture.
 *
 * The camera follows the same way, on its own: once it has stopped moving
 * only the camera is kept (`writeView`, a few numbers), so the picture opens
 * where the canvas will. A pan costs one timestamp per frame.
 */
export function persistSceneMirror(input: {
  readonly recorder: SceneMirrorRecorder;
  readonly store: SceneMirrorStore;
  readonly workspaceId: string;
  readonly reference?: WorkspaceRef;
  readonly pageId: () => string | null;
  /** The canvas's box in the window; `null` while it is not laid out. */
  readonly frame: () => SceneMirrorFrame | null;
  readonly isSettled: () => boolean;
  readonly now?: () => number;
  readonly delayMs?: number;
  /**
   * Quiet time after the last camera move before the camera is kept: the
   * editor keeps the camera it reopens through after the same quiet time, so
   * the picture and the canvas never disagree by more than a moment.
   */
  readonly viewDelayMs?: number;
}): () => void {
  const delay = input.delayMs ?? SCENE_MIRROR_SAVE_DELAY_MS;
  const key = workspaceViewIdentity(input.workspaceId, input.reference).key;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  const save = (): void => {
    timer = null;
    const pageId = input.pageId();
    const recording = input.recorder.snapshot();
    const frame = input.frame();
    if (pageId === null || recording === null || frame === null) return;
    void input.store.write({
      workspaceId: key,
      pageId,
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
  const now = input.now ?? Date.now;
  const viewDelay = input.viewDelayMs ?? EDITOR_SPACE_CHECKPOINT_DELAY_MS;
  let viewTimer: ReturnType<typeof setTimeout> | null = null;
  let viewMovedAt = 0;
  const saveView = (): void => {
    const pageId = input.pageId();
    const viewport = input.recorder.viewport();
    const frame = input.frame();
    if (pageId === null || viewport === null || frame === null) return;
    void input.store.writeView({ workspaceId: key, pageId, viewport, frame });
  };
  const attemptView = (): void => {
    viewTimer = null;
    if (disposed) return;
    const remaining = viewMovedAt + viewDelay - now();
    if (remaining > 0) viewTimer = setTimeout(attemptView, remaining);
    else saveView();
  };
  const unsubscribe = input.recorder.subscribe(schedule);
  const unsubscribeView = input.recorder.subscribeViewport(() => {
    viewMovedAt = now();
    viewTimer ??= setTimeout(attemptView, viewDelay);
  });
  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    unsubscribeView();
    if (timer !== null) {
      clearTimeout(timer);
      if (input.isSettled()) save();
    }
    if (viewTimer !== null) {
      clearTimeout(viewTimer);
      viewTimer = null;
      saveView();
    }
  };
}
