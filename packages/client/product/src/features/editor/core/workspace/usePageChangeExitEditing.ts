import type { CanvasStateBinding } from '../engine/canvasStateBinding';
import { useMountEffect } from '@repo/shared/react';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useEditingStore } from '@/features/editor/core/stores/editing';

/**
 * Mount-once hook: when the user switches to a different page, exit any
 * active text-editing session. Without this, switching pages mid-edit would
 * leave the editing store pointing at a node id that no longer corresponds
 * to anything on screen — the cursor would float, the caret state would be
 * stale, and subsequent edits could land on a node from the previous page.
 *
 * Uses `exitEditingSilently` — an undoable "Exit editing" entry tied to a
 * page switch would, on cmd+z, restore editing on a node that lives on the
 * (now non-active) previous page. The page navigation is its own user
 * action; the editing exit is just bookkeeping that follows it.
 *
 * Subscribes to `useActivePageStore` directly (not via a render hook) so the
 * effect doesn't re-fire on every page-id change — we just listen for the
 * transition. First mount intentionally does not fire `exitEditing` because
 * the subscriber only runs on subsequent state changes, never on subscribe.
 */
export function usePageChangeExitEditing(binding?: CanvasStateBinding): void {
  useMountEffect(() => {
    return (binding?.state.page ?? useActivePageStore).subscribe(
      (state, prev) => {
        if (state.activePageId !== prev.activePageId) {
          if (!binding || binding.isCurrent())
            (binding?.state.editing ?? useEditingStore)
              .getState()
              .exitEditingSilently();
        }
      },
    );
  });
}
