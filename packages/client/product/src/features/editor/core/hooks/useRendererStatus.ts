import {
  useRendererStatusStore,
  type RendererStatus,
} from '@/features/editor/core/stores/rendererStatus';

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

/**
 * Whether the main canvas no longer needs its loading placeholder: the
 * renderer has painted the document's first frame and reported itself ready,
 * or it failed, in which case `RendererFatalOverlay` speaks for the canvas
 * instead. Until then the canvas region keeps the placeholder the loading
 * surface showed, so opening a file reads as one continuous state.
 */
export function useCanvasLoadingPlaceholderLifted(): boolean {
  return useRendererStatusStore(
    (s) =>
      s.status.kind === 'fatal' ||
      (s.status.kind === 'ready' && s.firstFramePainted),
  );
}

/**
 * The page the main canvas is changing to, until it has painted it. `null` while the file itself
 * still opens: its own placeholder covers the canvas then.
 */
export function useOpeningPageId(): string | null {
  return useRendererStatusStore((s) =>
    s.status.kind === 'ready' && s.firstFramePainted ? s.openingPageId : null,
  );
}
