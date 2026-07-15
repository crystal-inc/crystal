import { useRendererStatusStore, type RendererStatus } from '@/features/editor/core/stores/rendererStatus';

/**
 * Reactive read of the single render-core backend's status. Components consume
 * this instead of importing the store directly (house rule). `RendererFatalOverlay`
 * uses it to show a visible message when render-core can't run — there is no Pixi
 * fallback to descend to.
 */
export function useRendererStatus(): RendererStatus {
  return useRendererStatusStore((s) => s.status);
}
