import type {
  AutoLayoutSizingPreviewPort,
  ContainerLabelSource,
  SceneRevealPort,
  CanvasAnimationPort,
  LandingPort,
  EyedropperSession,
  ClipboardHandler,
} from '@repo/renderer';
import type { CanvasPlayPort } from '../prototype/canvasPlayPort';

export interface CanvasEyedropperPort {
  start(session: EyedropperSession): () => void;
  cancel(): void;
}

export interface CanvasEngineResetPort {
  /** Hands the canvas's pointer to a play session (the prototype player). */
  readonly play?: CanvasPlayPort;
  readonly id: string;
  readonly sceneReveal?: SceneRevealPort;
  /** Large arrivals prepared off the canvas and revealed at once. */
  readonly landings?: LandingPort;
  readonly canvasAnimations?: CanvasAnimationPort;
  waitForImageAsset?(src: string): Promise<boolean> | null;
  getLoadedImageBytes?(src: string): Uint8Array | undefined;
  readonly containerLabels?: ContainerLabelSource;
  readonly eyedropper?: CanvasEyedropperPort;
  readonly dropFiles?: ClipboardHandler['dropFiles'];
  readonly cancelPendingImagePastes?: ClipboardHandler['cancelPendingImagePastes'];
  readonly autoLayoutPreview?: AutoLayoutSizingPreviewPort;
  beginReset(): Promise<void>;
  endReset(): void;
  resync(): void;
  settleApplied(): Promise<boolean>;
  awaitPresentedScene?(signal: AbortSignal): Promise<boolean>;
  subscribePresentationInvalidation?(listener: () => void): () => void;
}

let current: CanvasEngineResetPort | null = null;
let publicationGeneration = 0;
const listeners = new Set<() => void>();

export function getCurrentCanvasEngine(): CanvasEngineResetPort | null {
  return current;
}

export function publishCurrentCanvasEngine(
  engine: CanvasEngineResetPort | null,
): void {
  publicationGeneration++;
  if (current === engine) return;
  current?.eyedropper?.cancel();
  current?.autoLayoutPreview?.clearPreview();
  current = engine;
  for (const listener of listeners) listener();
}

export function subscribeCurrentCanvasEngine(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** An engine mount may release only the publication it made. */
export function publishOwnedCanvasEngine(
  engine: CanvasEngineResetPort,
): () => void {
  const generation = publicationGeneration + 1;
  publishCurrentCanvasEngine(engine);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (publicationGeneration === generation) publishCurrentCanvasEngine(null);
  };
}
