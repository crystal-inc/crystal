import type { Command } from 'prosemirror-state';
import { toggleMark } from 'prosemirror-commands';
import type * as Y from 'yjs';
import { textSchema } from './schema';
import { applyParagraphAttrToYFragment, findActiveMark } from './markOps';

export type ParagraphAlign = 'left' | 'center' | 'right' | 'justify';

export const toggleBold: Command = (state, dispatch) => {
  const existing = findActiveMark(state, textSchema.marks.fontWeight);
  const isBold = (existing?.attrs.value ?? 400) >= 600;
  return toggleMark(textSchema.marks.fontWeight, {
    value: isBold ? 400 : 700,
    variableRef: null,
  })(state, dispatch);
};

export const toggleItalic: Command = (state, dispatch) => {
  const existing = findActiveMark(state, textSchema.marks.fontStyle);
  const isItalic = (existing?.attrs.value ?? 'normal') === 'italic';
  return toggleMark(textSchema.marks.fontStyle, {
    value: isItalic ? 'normal' : 'italic',
    variableRef: null,
  })(state, dispatch);
};

export const toggleUnderline: Command = (state, dispatch) => {
  const existing = findActiveMark(state, textSchema.marks.textDecoration);
  const currentValue = existing?.attrs.value ?? 'none';
  let next: string;
  switch (currentValue) {
    case 'underline':        next = 'none';             break;
    case 'strike':           next = 'underline-strike'; break;
    case 'underline-strike': next = 'strike';           break;
    default:                 next = 'underline';        break;
  }
  return toggleMark(textSchema.marks.textDecoration, { value: next, variableRef: null })(state, dispatch);
};

export const toggleStrike: Command = (state, dispatch) => {
  const existing = findActiveMark(state, textSchema.marks.textDecoration);
  const currentValue = existing?.attrs.value ?? 'none';
  let next: string;
  switch (currentValue) {
    case 'strike':           next = 'none';             break;
    case 'underline':        next = 'underline-strike'; break;
    case 'underline-strike': next = 'underline';        break;
    default:                 next = 'strike';           break;
  }
  return toggleMark(textSchema.marks.textDecoration, { value: next, variableRef: null })(state, dispatch);
};

/**
 * Apply `textAlign` to every paragraph touched by the current PM selection.
 * Shared by the keymap (called from within the PM EditorView) AND by the
 * property-panel alignment button when the user is editing the text node
 * — both surfaces converge on this command so behavior stays in lockstep.
 *
 * The `fragmentResolver` argument lets the caller close over the Y.XmlFragment
 * for the active text node (the keymap captures it at mount; the panel
 * resolves it from the active editing context).
 *
 * Returns a PM `Command` so it can be bound directly in keymap. The `dispatch`
 * arg is intentionally ignored — `applyParagraphAttrToYFragment` writes to the
 * Y fragment directly, and the PM state is updated reactively via
 * y-prosemirror's `ySyncPlugin` observer. This keeps a single write path
 * through the CRDT and avoids dual-source races. Callers must still pass the
 * PM Command tuple `(state, dispatch)` to satisfy the type.
 */
export function setTextAlign(
  fragmentResolver: () => Y.XmlFragment | null,
  align: ParagraphAlign,
): Command {
  return (state) => {
    const fragment = fragmentResolver();
    if (!fragment) return false;
    const { from, to } = state.selection;
    applyParagraphAttrToYFragment(fragment, 'textAlign', align, { range: { from, to } });
    return true;
  };
}
