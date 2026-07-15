import type { CanvasBackend } from './engineFlip';

export type CanvasBackendStatus = 'loading' | CanvasBackend;

let status: CanvasBackendStatus = 'loading';
const listeners = new Set<() => void>();

export const canvasBackendStatus = {
  get(): CanvasBackendStatus {
    return status;
  },
  set(next: CanvasBackendStatus): void {
    if (status === next) return;
    status = next;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
} as const;
