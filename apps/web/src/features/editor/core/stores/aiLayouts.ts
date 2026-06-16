import { create } from 'zustand';
import type {
  Atom,
  AltLayoutOption,
  AltLayoutsPreviewMetadata,
} from '@repo/ai/experiments/alt-layouts';

/**
 * Session-local state for the alt-layout carousel: which frame we asked the AI
 * to re-arrange, whether we're still generating, and the resulting layout
 * options (each an `AltLayoutOption` carrying a `tree` over the frame's real
 * child ids). The `alt-layouts` experiment pushes a preview payload; the preview
 * consumer routes its metadata here (NOT through the generic LocalScene op path
 * — the carousel resolves each option's tree to pixel boxes and renders it by
 * cloning the real subtree). The carousel hook reads `status` + `options`.
 */
export type AiLayoutsStatus = 'idle' | 'generating' | 'ready';

interface AiLayoutsState {
  /** Frame a generation was requested for (and whose options we hold). */
  frameId: string | null;
  status: AiLayoutsStatus;
  analysis: string;
  options: readonly AltLayoutOption[];
  /** The deterministically-grouped blocks the options' trees reference. */
  atoms: readonly Atom[];

  /** Pill requested layouts for `frameId` — enter the generating state. */
  request: (frameId: string) => void;
  /** A preview payload arrived from the experiment. */
  receive: (meta: AltLayoutsPreviewMetadata) => void;
  /** Back to idle (pill collapsed / frame switched / teardown). */
  reset: () => void;
}

const EMPTY: readonly AltLayoutOption[] = Object.freeze([]);
const EMPTY_ATOMS: readonly Atom[] = Object.freeze([]);

export const useAiLayoutsStore = create<AiLayoutsState>((set, get) => ({
  frameId: null,
  status: 'idle',
  analysis: '',
  options: EMPTY,
  atoms: EMPTY_ATOMS,

  request: (frameId) =>
    set({ frameId, status: 'generating', analysis: '', options: EMPTY, atoms: EMPTY_ATOMS }),
  receive: (meta) => {
    // Drop a stale result for a frame we're no longer asking about.
    const current = get().frameId;
    if (current !== null && meta.frameId !== current) return;
    set({
      frameId: meta.frameId,
      status: 'ready',
      analysis: meta.analysis,
      options: meta.options,
      atoms: meta.atoms,
    });
  },
  reset: () =>
    set({ frameId: null, status: 'idle', analysis: '', options: EMPTY, atoms: EMPTY_ATOMS }),
}));
