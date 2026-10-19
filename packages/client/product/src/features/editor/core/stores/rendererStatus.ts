import { create } from 'zustand';

/**
 * Session-local status of the single canvas render-core backend.
 *
 * render-core is the only renderer. When the
 * canonical backend can't load/init, loses a WebGL context it can't restore, or
 * native host latches its IPC connection dead mid-session, `useCanvasEngine`
 * writes a `fatal`
 * status here and `RendererFatalOverlay` (mounted by the shell layout, above
 * the canvas layer) renders a visible, typed message. The document is never
 * touched, so the failure is a rendering outage, not data loss.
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

export const createRendererStatusStore = () =>
  create<RendererStatusState>((set) => ({
    status: { kind: 'pending' },
    setRendererStatus: (status) => set((s) => ({ ...s, status })),
  }));

export const useRendererStatusStore = createRendererStatusStore();
