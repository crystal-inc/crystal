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
  /**
   * Whether this canvas has painted the document since its renderer mounted:
   * the renderer reported the first frame whose tile schedule drained after
   * the page's scene was bound (`RenderCoreCanvasEngine.subscribeFirstFrame`).
   * `ready` alone says only that the engine initialized — nothing is drawn yet.
   * Reset whenever the status returns to `pending` (a remount).
   */
  firstFramePainted: boolean;
  setRendererStatus(status: RendererStatus): void;
  markFirstFramePainted(): void;
}

export const createRendererStatusStore = () =>
  create<RendererStatusState>((set) => ({
    status: { kind: 'pending' },
    firstFramePainted: false,
    setRendererStatus: (status) =>
      set((s) => ({
        ...s,
        status,
        firstFramePainted:
          status.kind === 'pending' ? false : s.firstFramePainted,
      })),
    markFirstFramePainted: () =>
      set((s) => (s.firstFramePainted ? s : { ...s, firstFramePainted: true })),
  }));

export const useRendererStatusStore = createRendererStatusStore();
