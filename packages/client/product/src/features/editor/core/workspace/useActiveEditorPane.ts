import { useSyncExternalStore } from 'react';
import { useEditorSpace, type EditorPane } from './EditorSpaceContext';

/** Which pane of a split owns the editor's focus — the one keyboard and commands act on. */
export type ActiveEditorPane = 'main' | 'side';

const noopSubscribe = () => () => {};
const noFocus = () => null;

/**
 * The pane a focused view belongs to.
 *
 * Main is the default answer, not one more case: nothing focused, a view that
 * has not registered yet, and a side tab that never takes focus (a "New tab"
 * tools picker, whose selection hands focus back to Main) all leave the
 * keyboard on Main, so that is the pane that reads as active.
 */
export function resolveActiveEditorPane(
  focusedViewId: string | null,
  sidePane: Pick<EditorPane, 'tabs'> | undefined,
): ActiveEditorPane {
  if (focusedViewId === null || !sidePane) return 'main';
  return sidePane.tabs.some(
    (tab) => tab.adapter.descriptor.viewId === focusedViewId,
  )
    ? 'side'
    : 'main';
}

/**
 * The active pane, following editor-space focus live.
 *
 * Focus lives in the editor space's own command registry rather than in React
 * state, so it is read through that registry's subscription: a pointer landing
 * in either canvas moves focus there without a render of its own, and this
 * hook is what makes the chrome follow it.
 */
export function useActiveEditorPane(): ActiveEditorPane {
  const editor = useEditorSpace();
  const space = editor?.space;
  const focusedViewId = useSyncExternalStore(
    space?.subscribe ?? noopSubscribe,
    space?.getFocusedViewId ?? noFocus,
  );
  return resolveActiveEditorPane(focusedViewId, editor?.sidePane);
}
