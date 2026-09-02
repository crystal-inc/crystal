import { keymap } from 'prosemirror-keymap';
import { baseKeymap } from 'prosemirror-commands';
import {
  splitListItem, liftListItem, sinkListItem, wrapInList,
} from 'prosemirror-schema-list';
import {
  toggleBold, toggleItalic, toggleUnderline, toggleStrike, setTextAlign,
  textSchema,
} from '@repo/engine/nodes';
import {
  Selection,
  TextSelection,
  type Command,
  type Plugin,
} from 'prosemirror-state';
import type * as Y from 'yjs';
import { layoutTextDoc } from '@repo/renderer/shapes/text/layout';
import {
  mapPMPosToLayout,
  locatePMPosAtInline,
  type CaretMarkLike,
} from '@repo/renderer/shapes/text/caretPosition';
import type { Mark } from 'prosemirror-model';
import type { EditingNodeSnapshot } from './selectionDecoration';

/**
 * Build the text-editor keymap plugin set.
 *
 * `fragment` is the Y.XmlFragment for the active text node — the paragraph
 * alignment shortcuts (`Mod-l/e/r/Shift-j`) close over it to write through
 * `setTextAlign` so the keymap and the property-panel alignment button share
 * one primitive (see `setTextAlign` doc comment in
 * `packages/engine/src/nodes/text/commands.ts`).
 *
 * `onUndo` / `onRedo` route Cmd+Z / Cmd+Shift+Z to workspace undo. The PM
 * editor is a contentEditable, which means the global `useUndoKeyboard`
 * listener (rooted on `window` via `useKeyDown`) skips it through the
 * canonical `isTypingInInput` helper. Binding undo here keeps both code
 * paths converging on the same `doc.undo.undo()` regardless of focus
 * state.
 */
export function buildTextKeymap(
  fragment: Y.XmlFragment,
  onUndo: () => void,
  onRedo: () => void,
): Plugin[] {
  const fragmentResolver = (): Y.XmlFragment => fragment;
  const undoCommand = () => { onUndo(); return true; };
  const redoCommand = () => { onRedo(); return true; };
  return [
    keymap({
      'Mod-z': undoCommand,
      'Mod-Shift-z': redoCommand,
      'Mod-y': redoCommand,
      'Mod-b': toggleBold(fragmentResolver),
      'Mod-i': toggleItalic(fragmentResolver),
      'Mod-u': toggleUnderline(fragmentResolver),
      'Mod-Shift-x': toggleStrike(fragmentResolver),
      'Mod-l': setTextAlign(fragmentResolver, 'left'),
      'Mod-e': setTextAlign(fragmentResolver, 'center'),
      'Mod-r': setTextAlign(fragmentResolver, 'right'),
      'Mod-Shift-j': setTextAlign(fragmentResolver, 'justify'),
      Enter: splitListItem(textSchema.nodes.list_item),
      Tab: sinkListItem(textSchema.nodes.list_item),
      'Shift-Tab': liftListItem(textSchema.nodes.list_item),
      'Mod-Shift-7': wrapInList(textSchema.nodes.ordered_list),
      'Mod-Shift-8': wrapInList(textSchema.nodes.bullet_list),
    }),
    keymap(baseKeymap),
  ];
}

/**
 * PM's `EditorState.storedMarks` is `readonly Mark[] | null`. The renderer's
 * caret mapper accepts the structural subset {@link CaretMarkLike} so it
 * doesn't grow a `prosemirror-model` dependency. The structural fields
 * (`type.name`, `attrs`) match PM's `Mark` shape exactly — widening only.
 */
function toCaretMarks(
  marks: readonly Mark[] | null,
): readonly CaretMarkLike[] | null {
  return marks;
}

/**
 * The in-thread layout the arrow keys navigate by.
 *
 * POSITIONS, not intrinsic geometry (CRY-165): this decides which line a caret
 * moves to, and writes no transform. It stays on `layoutTextDoc` for that
 * reason.
 *
 * Known gap, deliberately not closed here: `selectionDecoration` prefers
 * render-core's layout SNAPSHOT and only falls back in-thread, while this reads
 * in-thread unconditionally. The two therefore disagree about line breaks
 * wherever shaping differs from per-grapheme Canvas measurement, so a caret can
 * arrow to a line boundary that is not the one painted. Fixing it means passing
 * the same `getLayoutSnapshot` through to this keymap.
 */
function buildLayoutForNode(node: EditingNodeSnapshot) {
  const { text, transform } = node.components;
  return layoutTextDoc(text.doc, {
    boxWidth: transform.width,
    boxHeight: transform.height,
    autoResize: text.autoResize,
    verticalAlign: text.verticalAlign,
    textTruncation: text.textTruncation,
    maxLines: text.maxLines,
  });
}

/**
 * Vertical-arrow + Home/End navigation that reads the same engine layout
 * that paints the caret. PM's `baseKeymap` ArrowDown navigates via
 * `Range.getClientRects` against the contenteditable's DOM lines — those
 * lines can drift from canvas-painted lines on proportional fonts, percent
 * line-height, or any font-fallback divergence. Mounting this keymap with
 * HIGHER priority than `baseKeymap` makes vertical navigation match the
 * caret's visible path by construction.
 *
 * `getNode` returns the live editing node snapshot — same closure
 * `selectionDecorationPlugin` consumes, so layout decisions stay coherent
 * across caret painting and arrow navigation.
 *
 * Returns `false` (falls through to PM defaults) when:
 * - there's no editing node (page swap, teardown);
 * - an IME composition is active (never disturb composition);
 * - the move would walk past the first/last line.
 */
export function buildNavigationKeymap(
  getNode: () => EditingNodeSnapshot | null,
): Plugin {
  function collapseHorizontal(toStart: boolean): Command {
    return (state, dispatch) => {
      if (state.selection.empty) return false;
      const boundary = toStart ? state.selection.from : state.selection.to;
      const bias = toStart ? 1 : -1;
      dispatch?.(
        state.tr.setSelection(
          Selection.near(state.doc.resolve(boundary), bias),
        ),
      );
      return true;
    };
  }

  function move(direction: 1 | -1, extend: boolean): Command {
    return (state, dispatch, view) => {
      if (view?.composing) return false;
      const node = getNode();
      if (node === null) return false;
      const layout = buildLayoutForNode(node);
      if (layout.lines.length === 0) return false;
      const caret = mapPMPosToLayout({
        pmPos: state.selection.head,
        layout,
        containerInlineSize: node.components.transform.width,
        storedMarks: toCaretMarks(state.storedMarks),
      });
      const targetIndex = caret.line + direction;
      if (targetIndex < 0 || targetIndex >= layout.lines.length) return false;
      const targetLine = layout.lines[targetIndex]!;
      const pmPos = locatePMPosAtInline({
        line: targetLine,
        targetInlineStart: caret.inlineStart,
        containerInlineSize: node.components.transform.width,
      });
      if (dispatch) {
        const anchor = extend ? state.selection.anchor : pmPos;
        dispatch(state.tr.setSelection(TextSelection.create(state.doc, anchor, pmPos)));
      }
      return true;
    };
  }

  function moveToLineEdge(toStart: boolean, extend: boolean): Command {
    return (state, dispatch, view) => {
      if (view?.composing) return false;
      const node = getNode();
      if (node === null) return false;
      const layout = buildLayoutForNode(node);
      if (layout.lines.length === 0) return false;
      const caret = mapPMPosToLayout({
        pmPos: state.selection.head,
        layout,
        containerInlineSize: node.components.transform.width,
        storedMarks: toCaretMarks(state.storedMarks),
      });
      const line = layout.lines[caret.line]!;
      const pos = toStart ? line.pmStart : line.pmEnd;
      if (dispatch) {
        const anchor = extend ? state.selection.anchor : pos;
        dispatch(state.tr.setSelection(TextSelection.create(state.doc, anchor, pos)));
      }
      return true;
    };
  }

  return keymap({
    ArrowLeft: collapseHorizontal(true),
    ArrowRight: collapseHorizontal(false),
    ArrowDown: move(1, false),
    ArrowUp: move(-1, false),
    'Shift-ArrowDown': move(1, true),
    'Shift-ArrowUp': move(-1, true),
    Home: moveToLineEdge(true, false),
    End: moveToLineEdge(false, false),
    'Shift-Home': moveToLineEdge(true, true),
    'Shift-End': moveToLineEdge(false, true),
  });
}
