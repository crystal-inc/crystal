import { useRendererStatusStore, type RendererStatus } from '@/features/editor/core/stores/rendererStatus';

/**
 * Reactive read of the single render-core backend's status. Components consume
 * this instead of importing the store directly (house rule). `RendererFatalOverlay`
 * uses it to show a visible message when render-core cannot run. It is a plain
 * store read with no provider of its own, which is what lets that overlay be
 * mounted in the shell layout instead of under the canvas it reports on.
 */
export function useRendererStatus(): RendererStatus {
  return useRendererStatusStore((s) => s.status);
}
