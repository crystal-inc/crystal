import { create } from 'zustand';

/**
 * Session-local status of the single canvas render-core backend.
 *
 * render-core is the ONLY renderer — there is no PixiJS fallback rung. When the
 * canonical backend can't load/init, loses a WebGL context it can't restore, or
 * (native) latches its IPC host dead mid-session, there is nowhere to descend to.
 * Rather than leave a black canvas silently, `useCanvasEngine` writes a `fatal`
 * status here and `RendererFatalOverlay` (mounted in `CanvasRoot`) renders a
 * visible, typed message. The document is never touched, so the failure is a
 * rendering outage, not data loss.
 *
 * Purely a per-tab signal — not persisted, not in the document.
 */
export type RendererStatus =
  | { kind: 'pending' }
  | { kind: 'ready' }
  | { kind: 'fatal'; reason: string };

interface RendererStatusState {
  status: RendererStatus;
  setRendererStatus(status: RendererStatus): void;
}

export const useRendererStatusStore = create<RendererStatusState>((set) => ({
  status: { kind: 'pending' },
  setRendererStatus: (status) => set((s) => ({ ...s, status })),
}));
