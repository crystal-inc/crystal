import type { NodeId } from '@repo/engine/nodes';
import { useCanvasEditingStore } from '../hooks/useCanvasState';

/**
 * The Text property panel's edit scope — a first-class concept that drives
 * both reads (what the panel displays) and writes (what a button click
 * affects). Three cases, all unified through this single primitive:
 *
 *  - `whole`: no active editor (or the active editor's node isn't in the
 *    panel's selection). Reads walk every run / paragraph; writes fan out
 *    to whole fragments of every selected text node.
 *  - `range`: active editor with a non-empty PM selection. Reads restrict to
 *    the selected slice; writes apply only to that slice on the active node.
 *  - `cursor`: active editor with a collapsed cursor. Reads pull marks via
 *    `$pos.marks()` so a caret between two bold characters reports bold;
 *    paragraph attrs / list style come from the paragraph containing the
 *    cursor. Mark writes set PM `storedMarks` (next-typed character inherits
 *    them — standard PM idiom); paragraph-attr / list-kind writes apply to
 *    the containing paragraph.
 *
 * Centralising the scope here means the panel section, the read hook, and
 * the write dispatcher never have to re-derive "is the user editing this
 * node and is the selection collapsed?" independently — one derivation,
 * three consumers, no drift.
 */
export type TextEditScope =
  | { kind: 'whole' }
  | { kind: 'range'; nodeId: NodeId; from: number; to: number }
  | { kind: 'cursor'; nodeId: NodeId; pos: number };

/**
 * Per-node read mode derived from a `TextEditScope` plus a specific node id.
 * The active editor's node mirrors the scope; every other node in a
 * multi-selection always reads `whole` (their PM selection is implicit /
 * absent, so the panel falls back to "everything in this node").
 *
 * Kept separate from `TextEditScope` because the read function operates per
 * node and shouldn't carry the scope's `nodeId` (which is only meaningful at
 * the scope level — "which node owns the active editor").
 */
export type NodeReadMode =
  | { kind: 'whole' }
  | { kind: 'range'; from: number; to: number }
  | { kind: 'cursor'; pos: number };

/**
 * Derive the panel's scope from the editing store + the panel's current
 * `ids`. Returns `whole` when no editor is active, or when the active
 * editor's node isn't part of the panel's selection (a stale editing
 * session — the panel shouldn't behave as if cursor mode applied).
 */
export function useTextEditScope(ids: readonly NodeId[]): TextEditScope {
  const editingNodeId = useCanvasEditingStore((s) => s.nodeId);
  const cursorPos = useCanvasEditingStore((s) => s.cursorPos);
  const selectionStart = useCanvasEditingStore((s) => s.selectionStart);
  const selectionEnd = useCanvasEditingStore((s) => s.selectionEnd);

  if (editingNodeId === null || !ids.includes(editingNodeId)) {
    return { kind: 'whole' };
  }
  if (
    selectionStart !== null &&
    selectionEnd !== null &&
    selectionStart !== selectionEnd
  ) {
    return {
      kind: 'range',
      nodeId: editingNodeId,
      from: Math.min(selectionStart, selectionEnd),
      to: Math.max(selectionStart, selectionEnd),
    };
  }
  return { kind: 'cursor', nodeId: editingNodeId, pos: cursorPos };
}

/** Pure mapping from a global scope to the read mode for one specific node. */
export function modeForNode(
  scope: TextEditScope,
  nodeId: NodeId,
): NodeReadMode {
  if (scope.kind === 'whole') return { kind: 'whole' };
  if (scope.nodeId !== nodeId) return { kind: 'whole' };
  if (scope.kind === 'range')
    return { kind: 'range', from: scope.from, to: scope.to };
  return { kind: 'cursor', pos: scope.pos };
}
