import { create } from 'zustand';
import type { AltLayoutResolved, AltLayoutsPreviewMetadata } from '@repo/ai/experiments/alt-layouts';

/**
 * Session-local state for the alt-layout carousel: which frame we asked the AI
 * to re-arrange, whether we're still generating, and the resulting layouts. The
 * `alt-layouts` experiment pushes a preview payload; the preview consumer routes
 * its metadata here (NOT through the generic LocalScene op path — the carousel
 * renders each layout itself by cloning the real subtree). The carousel hook
 * reads `status` + `layouts`.
 */
export type AiLayoutsStatus = 'idle' | 'generating' | 'ready';

interface AiLayoutsState {
  /** Frame a generation was requested for (and whose layouts we hold). */
  frameId: string | null;
  status: AiLayoutsStatus;
  analysis: string;
  layouts: readonly AltLayoutResolved[];

  /** Pill requested layouts for `frameId` — enter the generating state. */
  request: (frameId: string) => void;
  /** A preview payload arrived from the experiment. */
  receive: (meta: AltLayoutsPreviewMetadata) => void;
  /** Back to idle (pill collapsed / frame switched / teardown). */
  reset: () => void;
}

const EMPTY: readonly AltLayoutResolved[] = Object.freeze([]);

export const useAiLayoutsStore = create<AiLayoutsState>((set, get) => ({
  frameId: null,
  status: 'idle',
  analysis: '',
  layouts: EMPTY,

  request: (frameId) => set({ frameId, status: 'generating', analysis: '', layouts: EMPTY }),
  receive: (meta) => {
    // Drop a stale result for a frame we're no longer asking about.
    const current = get().frameId;
    if (current !== null && meta.frameId !== current) return;
    set({ frameId: meta.frameId, status: 'ready', analysis: meta.analysis, layouts: meta.layouts });
  },
  reset: () => set({ frameId: null, status: 'idle', analysis: '', layouts: EMPTY }),
}));
