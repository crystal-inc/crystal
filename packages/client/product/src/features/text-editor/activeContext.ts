import type * as Y from 'yjs';
import type { EditorView } from 'prosemirror-view';

/**
 * Active editing context — module-level singleton consumed by surfaces that
 * route through the live PM EditorView (e.g. the property-panel alignment
 * button calling `setTextAlign`). Kept off the Zustand store because the
 * EditorView and Y.XmlFragment are non-serializable handles that should never
 * drive React re-renders.
 */
export interface ActiveTextEditingContext {
  view: EditorView;
  fragment: Y.XmlFragment;
}

let activeContext: ActiveTextEditingContext | null = null;

/**
 * Returns the live PM view + Y fragment when a text node is being edited, or
 * `null` when not in edit mode. Used by `TextInputs` so the alignment button
 * can share the `setTextAlign` primitive with the keymap.
 */
export function getActiveTextEditingContext(): ActiveTextEditingContext | null {
  return activeContext;
}

/** Set the singleton — called by `editMode.mount` after constructing the editor. */
export function setActiveTextEditingContext(ctx: ActiveTextEditingContext): void {
  activeContext = ctx;
}

/** Clear the singleton — called by `editMode.unmount`. */
export function clearActiveTextEditingContext(): void {
  activeContext = null;
}
