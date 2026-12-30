import type { ViewportState } from '@repo/engine/geometry';
import type { RenderCoreHost } from '@repo/renderer/render-core/RenderCoreHost';
import type { WorkspaceRef } from '@repo/workspace';
import { workspaceViewIdentity } from '../workspace/workspaceViewIdentity';
import type { SceneMirrorFrame, SceneMirrorStore } from './sceneMirrorStore';

/** Quiet time after the last change of the scene or the camera before the still is taken. */
export const SCENE_STILL_DELAY_MS = 2000;
/**
 * The longer side of a still, in pixels. It is only ever shown under the
 * placeholder's blur, which hides everything finer than this.
 */
export const SCENE_STILL_SIDE = 384;
/** How far the still's shape may be from the canvas box: rounding, not a resize. */
const SHAPE_TOLERANCE = 0.02;

/**
 * Keep, in `store`, a small still of what a canvas shows of `workspaceId` each
 * time its scene and camera come to rest. Like the recording
 * (`persistSceneMirror`), it is taken only while nothing transient is drawn,
 * and only of the page the file opens on. The first change of the document, on
 * whichever page, or of that page's drawn scene (a font, an image, the canvas
 * colour) takes the kept still away, so none is ever of an older design than the
 * one this device last had open. Leaving takes none and waits for none.
 */
export function persistSceneStill(input: {
  readonly readScreenStill: NonNullable<RenderCoreHost['readScreenStill']>;
  readonly store: Pick<SceneMirrorStore, 'writeStill'>;
  readonly workspaceId: string;
  readonly reference?: WorkspaceRef;
  /** Notified after every change of the document, drawn or not. */
  readonly subscribeDocument: (listener: () => void) => () => void;
  /** Notified after every change of the drawn scene. */
  readonly subscribeScene: (listener: () => void) => () => void;
  readonly subscribeCamera: (listener: () => void) => () => void;
  readonly camera: () => ViewportState;
  readonly pageId: () => string | null;
  readonly openingPage: () =>
    { readonly id: string; readonly first: boolean } | undefined;
  readonly frame: () => SceneMirrorFrame | null;
  /** The canvas colour now drawn, 0xRRGGBB; `null` before the first one. */
  readonly canvasColor: () => number | null;
  readonly isSettled: () => boolean;
  readonly now?: () => number;
  readonly delayMs?: number;
}): () => void {
  const delay = input.delayMs ?? SCENE_STILL_DELAY_MS;
  const key = workspaceViewIdentity(input.workspaceId, input.reference).key;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  /** Raised by every change, so a still read across one is dropped. */
  let changes = 0;
  /** Whether the store may hold a still: one of an earlier visit, or this one's. */
  let kept = true;
  /** The page the file opens on, while the canvas shows it. */
  const shownOpening = () => {
    const opening = input.openingPage();
    return opening !== undefined && opening.id === input.pageId()
      ? opening
      : null;
  };

  const take = async (): Promise<void> => {
    timer = null;
    if (!input.isSettled()) {
      schedule();
      return;
    }
    const opening = shownOpening();
    if (opening === null) return;
    const frame = input.frame();
    const canvasColor = input.canvasColor();
    if (frame === null || canvasColor === null) return;
    const { x, y, scale } = input.camera();
    const taken = changes;
    const still = await input.readScreenStill(SCENE_STILL_SIDE);
    if (disposed || still === null || taken !== changes) return;
    const shape = (still.width * frame.height) / (still.height * frame.width);
    if (Math.abs(shape - 1) > SHAPE_TOLERANCE) return;
    kept = true;
    void input.store.writeStill(key, {
      pageId: opening.id,
      firstPage: opening.first,
      savedAt: (input.now ?? Date.now)(),
      camera: { x, y, scale },
      frame,
      canvasColor,
      ...still,
    });
  };
  const schedule = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => void take(), delay);
  };
  const changed = (): void => {
    changes += 1;
    schedule();
  };
  const outdated = (): void => {
    if (kept) {
      kept = false;
      void input.store.writeStill(key, null);
    }
    changed();
  };
  const offDocument = input.subscribeDocument(outdated);
  // Another page being drawn says nothing about the page the file opens on.
  const offScene = input.subscribeScene(() =>
    shownOpening() === null ? changed() : outdated(),
  );
  const offCamera = input.subscribeCamera(changed);
  return () => {
    if (disposed) return;
    disposed = true;
    offDocument();
    offScene();
    offCamera();
    if (timer !== null) clearTimeout(timer);
  };
}
