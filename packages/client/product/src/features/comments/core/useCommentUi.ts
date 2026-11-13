import { useShallow } from 'zustand/react/shallow';
import { useCommentUiStore } from './commentUiStore';

/** The comment layer's open thread and draft, with their actions. */
export function useCommentUi() {
  return useCommentUiStore(
    useShallow((state) => ({
      open: state.open,
      draft: state.draft,
      openThread: state.openThread,
      startDraft: state.startDraft,
      close: state.close,
    })),
  );
}
