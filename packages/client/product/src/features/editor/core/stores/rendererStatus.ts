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
 * Purely a per-tab signal, not persisted, not in the document.
 */
export type RendererStatus =
  { kind: 'pending' } | { kind: 'ready' } | { kind: 'fatal'; reason: string };

interface RendererStatusState {
  status: RendererStatus;
  /**
   * Whether this canvas has painted the document since its renderer mounted:
   * the renderer reported the first frame whose tile schedule drained after
   * the page's scene was bound (`RenderCoreCanvasEngine.subscribeFirstFrame`).
   * `ready` alone says only that the engine initialized. Nothing is drawn yet.
   * Reset whenever the status returns to `pending` (a remount).
   */
  firstFramePainted: boolean;
  /**
   * The page the canvas is changing to, from the reader's choice until that
   * page's first painted frame; `null` while the canvas shows the active page.
   * A remounted canvas starts without one.
   */
  openingPageId: string | null;
  setRendererStatus(status: RendererStatus): void;
  setOpeningPage(pageId: string | null): void;
  /** `pageId` is the page the painted frame shows. */
  markFirstFramePainted(pageId: string | null): void;
}

export const createRendererStatusStore = () =>
  create<RendererStatusState>((set) => ({
    status: { kind: 'pending' },
    firstFramePainted: false,
    openingPageId: null,
    setRendererStatus: (status) =>
      set(
        status.kind === 'pending'
          ? { status, firstFramePainted: false, openingPageId: null }
          : { status },
      ),
    setOpeningPage: (openingPageId) => set({ openingPageId }),
    markFirstFramePainted: (pageId) =>
      set((s) => ({
        firstFramePainted: true,
        // A late frame of the page being left says nothing about the next one.
        openingPageId: s.openingPageId === pageId ? null : s.openingPageId,
      })),
  }));

export const useRendererStatusStore = createRendererStatusStore();
