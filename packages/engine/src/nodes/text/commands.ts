import type { Command, EditorState } from 'prosemirror-state';
import type { MarkType } from 'prosemirror-model';
import type * as Y from 'yjs';
import { textSchema } from './schema';
import { findActiveMark } from './markOps';
import { editDetachedTextBody, type TextBodyEditor } from './textBody';

/**
 * The body a command edits: a scene-owned body through its graph's
 * `editTextBody` (`{ editTextBody: (edit) => graph.editTextBody(id, edit) }`),
 * or an explicitly supplied fragment — the one an editor view is bound to.
 */
export type TextBodyCommandTarget =
  | { readonly editTextBody: TextBodyEditor }
  | (() => Y.XmlFragment | null);

function editCommandTarget(
  target: TextBodyCommandTarget,
  edit: Parameters<TextBodyEditor>[0],
): boolean {
  if (typeof target !== 'function') return target.editTextBody(edit);
  const fragment = target();
  if (!fragment) return false;
  editDetachedTextBody(fragment, edit);
  return true;
}

export type ParagraphAlign = 'left' | 'center' | 'right' | 'justify';

/**
 * Set the value of a value-carrying mark over the active PM selection.
 *
 * Single write path through the CRDT: the body's `applyMark` walks the
 * Y fragment, opens a headless PM state, addMarks the new value, syncs
 * back. y-prosemirror's `ySyncPlugin` picks up the change and updates the
 * live PM view. Mirrors the pattern in `setTextAlign` for paragraph
 * attrs — keymap commands close over the Y fragment instead of riding
 * PM transactions whose chained `removeMark + addMark` steps don't
 * reliably replace value-carrying marks under y-prosemirror sync.
 *
 * For collapsed selections (cursor only) the range still uses
 * `state.selection.from/to` (which collapse to the same position) so
 * `applyMark` no-ops. The "next-typed character inherits the
 * new value" UX uses PM's `storedMarks` and is wired via the editor
 * mount, not this command — typing a character invokes the schema's
 * default mark merging.
 */
function setMarkValue(
  target: TextBodyCommandTarget,
  markType: MarkType,
  attrs: { value: unknown; tokenRef?: string | null },
): Command {
  return (state) => {
    const { from, to } = state.selection;
    return editCommandTarget(target, (body) =>
      body.applyMark(markType.name, attrs.value, {
        tokenRef: attrs.tokenRef ?? null,
        range: { from, to },
      }),
    );
  };
}

export function toggleBold(fragmentResolver: TextBodyCommandTarget): Command {
  return (state, dispatch, view) => {
    const existing = findActiveMark(state, textSchema.marks.fontWeight);
    const isBold = (existing?.attrs.value ?? 400) >= 600;
    return setMarkValue(fragmentResolver, textSchema.marks.fontWeight, {
      value: isBold ? 400 : 700,
    })(state, dispatch, view);
  };
}

export function toggleItalic(fragmentResolver: TextBodyCommandTarget): Command {
  return (state, dispatch, view) => {
    const existing = findActiveMark(state, textSchema.marks.fontStyle);
    const isItalic = (existing?.attrs.value ?? 'normal') === 'italic';
    return setMarkValue(fragmentResolver, textSchema.marks.fontStyle, {
      value: isItalic ? 'normal' : 'italic',
    })(state, dispatch, view);
  };
}

function nextDecoration(current: string, axis: 'underline' | 'strike'): string {
  // Underline axis cycle: {none, strike} carry the strike bit, {underline,
  // underline-strike} carry both — flipping the underline bit toggles
  // between paired states.
  if (axis === 'underline') {
    switch (current) {
      case 'underline':
        return 'none';
      case 'strike':
        return 'underline-strike';
      case 'underline-strike':
        return 'strike';
      default:
        return 'underline';
    }
  }
  switch (current) {
    case 'strike':
      return 'none';
    case 'underline':
      return 'underline-strike';
    case 'underline-strike':
      return 'underline';
    default:
      return 'strike';
  }
}

function currentDecoration(state: EditorState): string {
  return (
    (findActiveMark(state, textSchema.marks.textDecoration)?.attrs.value as
      | string
      | undefined) ?? 'none'
  );
}

export function toggleUnderline(
  fragmentResolver: TextBodyCommandTarget,
): Command {
  return (state, dispatch, view) => {
    const next = nextDecoration(currentDecoration(state), 'underline');
    return setMarkValue(fragmentResolver, textSchema.marks.textDecoration, {
      value: next,
    })(state, dispatch, view);
  };
}

export function toggleStrike(fragmentResolver: TextBodyCommandTarget): Command {
  return (state, dispatch, view) => {
    const next = nextDecoration(currentDecoration(state), 'strike');
    return setMarkValue(fragmentResolver, textSchema.marks.textDecoration, {
      value: next,
    })(state, dispatch, view);
  };
}

/**
 * Apply `textAlign` to every paragraph touched by the current PM selection.
 * Shared by the keymap (called from within the PM EditorView) AND by the
 * property-panel alignment button when the user is editing the text node
 * — both surfaces converge on this command so behavior stays in lockstep.
 *
 * The `fragmentResolver` target lets the caller close over the body
 * for the active text node (the keymap captures it at mount; the panel
 * resolves it from the active editing context).
 *
 * Returns a PM `Command` so it can be bound directly in keymap. The `dispatch`
 * arg is intentionally ignored — the body's `applyParagraphAttr` writes to the
 * Y fragment directly, and the PM state is updated reactively via
 * y-prosemirror's `ySyncPlugin` observer. This keeps a single write path
 * through the CRDT and avoids dual-source races. Callers must still pass the
 * PM Command tuple `(state, dispatch)` to satisfy the type.
 */
export function setTextAlign(
  fragmentResolver: TextBodyCommandTarget,
  align: ParagraphAlign,
): Command {
  return (state) => {
    const { from, to } = state.selection;
    return editCommandTarget(fragmentResolver, (body) =>
      body.applyParagraphAttr('textAlign', align, { range: { from, to } }),
    );
  };
}
