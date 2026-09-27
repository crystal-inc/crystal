import type { AutoLayoutSizingPreviewPort } from '@repo/renderer';
export interface CanvasEngineResetPort {
  readonly id: string;
  readonly autoLayoutPreview?: AutoLayoutSizingPreviewPort;
  beginReset(): Promise<void>;
  endReset(): void;
  resync(): void;
  settleApplied(): Promise<boolean>;
  awaitPresentedScene?(signal: AbortSignal): Promise<boolean>;
  subscribePresentationInvalidation?(listener: () => void): () => void;
}

let current: CanvasEngineResetPort | null = null;
const listeners = new Set<() => void>();

export function getCurrentCanvasEngine(): CanvasEngineResetPort | null {
  return current;
}

export function publishCurrentCanvasEngine(
  engine: CanvasEngineResetPort | null,
): void {
  if (current === engine) return;
  current?.autoLayoutPreview?.clearPreview();
  current = engine;
  for (const listener of listeners) listener();
}

export function subscribeCurrentCanvasEngine(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
