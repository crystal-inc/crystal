import type * as Y from 'yjs';
import type { EditorState } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';

/**
 * Active editing context — module-level singleton consumed by surfaces that
 * route through the live PM EditorView (e.g. the property-panel alignment
 * button calling `setTextAlign`). Kept off the Zustand store because the
 * EditorView and Y.XmlFragment are non-serializable handles.
 *
 * React consumers subscribe to the numeric revision below. The handles
 * themselves never enter React state; the revision only tells consumers to
 * re-read the current EditorView state after a local PM transaction.
 */
export interface ActiveTextEditingContext {
  nodeId: string;
  view: EditorView;
  fragment: Y.XmlFragment;
}

let activeContext: ActiveTextEditingContext | null = null;
const activeContextListeners = new Set<() => void>();
export interface ActiveTextEditingContextSnapshot {
  readonly context: ActiveTextEditingContext | null;
  readonly state: EditorState | null;
}
let activeContextSnapshot: ActiveTextEditingContextSnapshot = {
  context: activeContext,
  state: null,
};

function publishActiveTextEditingContextChange(): void {
  activeContextSnapshot = {
    context: activeContext,
    state: activeContext?.view.state ?? null,
  };
  for (const listener of activeContextListeners) listener();
}

/**
 * Returns the live PM view + Y fragment when a text node is being edited, or
 * `null` when not in edit mode. Used by `TextInputs` so the alignment button
 * can share the `setTextAlign` primitive with the keymap.
 */
export function getActiveTextEditingContext(): ActiveTextEditingContext | null {
  return activeContext;
}

/** Set the singleton — called by `editMode.mount` after constructing the editor. */
export function setActiveTextEditingContext(
  ctx: ActiveTextEditingContext,
): void {
  activeContext = ctx;
  publishActiveTextEditingContextChange();
}

/** Clear the singleton — called by `editMode.unmount`. */
export function clearActiveTextEditingContext(): void {
  if (activeContext === null) return;
  activeContext = null;
  publishActiveTextEditingContextChange();
}

/** Publish a PM state change without moving non-serializable handles. */
export function notifyActiveTextEditingContextChanged(): void {
  publishActiveTextEditingContextChange();
}

/** React external-store subscription for live property-panel reads. */
export function subscribeActiveTextEditingContext(
  listener: () => void,
): () => void {
  activeContextListeners.add(listener);
  return () => {
    activeContextListeners.delete(listener);
  };
}

/** Referentially stable snapshot consumed by `useSyncExternalStore`. */
export function getActiveTextEditingContextSnapshot(): ActiveTextEditingContextSnapshot {
  return activeContextSnapshot;
}
