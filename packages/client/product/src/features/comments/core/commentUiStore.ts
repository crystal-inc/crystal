import { create } from 'zustand';
import type { CommentAnchor } from '@repo/workspace';
import type { Point } from '@repo/engine/geometry';

/** A comment being written: where it will be pinned, before anything is stored. */
export interface CommentDraft {
  readonly docId: string;
  readonly viewId: string;
  readonly anchor: CommentAnchor;
  /** The world point the pin was placed on. */
  readonly world: Point;
}

export interface OpenCommentThread {
  readonly threadId: string;
  readonly docId: string;
  readonly pageId: string;
  readonly viewId: string;
  /** Focus the reply box: the thread was just posted from here. */
  readonly focusReply?: boolean;
}

interface CommentUiState {
  /** The thread shown, and the document, page and canvas view it was opened in. */
  readonly open: OpenCommentThread | null;
  readonly draft: CommentDraft | null;
  /** Threads whose hand-off from this client is still running. */
  readonly handOffs: readonly string[];
  openThread(open: OpenCommentThread): void;
  startDraft(draft: CommentDraft): void;
  close(): void;
  setHandOffRunning(threadId: string, running: boolean): void;
}

/** What the comment layer shows: one open thread or one draft at a time, editor-wide. */
export const useCommentUiStore = create<CommentUiState>((set) => ({
  open: null,
  draft: null,
  handOffs: [],
  openThread: (open) => set({ open, draft: null }),
  startDraft: (draft) => set({ draft, open: null }),
  close: () => set({ open: null, draft: null }),
  setHandOffRunning: (threadId, running) =>
    set((state) => ({
      handOffs: running
        ? [...state.handOffs.filter((id) => id !== threadId), threadId]
        : state.handOffs.filter((id) => id !== threadId),
    })),
}));
