/**
 * Global keyboard shortcuts for selection-driven actions:
 *
 *   align/distribute combos (Alt+A/D/W/S/H/V, Alt+Cmd+H/V)
 *   Cmd/Ctrl+A         — select all in current scope
 *   Tab / Shift+Tab    — cycle to next/previous sibling (single selection)
 *   Escape             — select parent if unique, else clear selection
 *
 * Every shortcut is gated on `!isTypingInInput()` so typing in property /
 * layers / variables fields doesn't accidentally re-align the canvas.
 *
 * Mounted ONCE at the editor root (alongside `useUndoKeyboard`).
 */

import { useMountEffect } from '@repo/shared/react';
import { alignNodes, distributeNodes } from '@repo/engine/operations';
import type { WorkspaceDoc } from '@repo/workspace';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { matchesShortcut, isKey } from '@/shared/utils/keyboard';
import {
  currentScopeChildren,
  nextSibling,
  prevSibling,
  uniqueParentOrClear,
} from '@/features/editor/core/utils/selectionNavigation';

function isTypingInInput(): boolean {
  const a = document.activeElement;
  if (!a) return false;
  if (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') return true;
  if ((a as HTMLElement).isContentEditable) return true;
  return false;
}

type AlignAxis = 'horizontal' | 'vertical';
type AlignAnchor = 'start' | 'center' | 'end';

interface AlignCombo {
  key: string;
  modifiers: ('ctrl' | 'shift' | 'alt')[];
  axis: AlignAxis;
  anchor: AlignAnchor;
  label: string;
}

const ALIGN_COMBOS: AlignCombo[] = [
  { key: 'a', modifiers: ['alt'], axis: 'horizontal', anchor: 'start',  label: 'Align left' },
  { key: 'd', modifiers: ['alt'], axis: 'horizontal', anchor: 'end',    label: 'Align right' },
  { key: 'w', modifiers: ['alt'], axis: 'vertical',   anchor: 'start',  label: 'Align top' },
  { key: 's', modifiers: ['alt'], axis: 'vertical',   anchor: 'end',    label: 'Align bottom' },
  { key: 'h', modifiers: ['alt'], axis: 'horizontal', anchor: 'center', label: 'Align center H' },
  { key: 'v', modifiers: ['alt'], axis: 'vertical',   anchor: 'center', label: 'Align center V' },
];

interface DistributeCombo {
  key: string;
  modifiers: ('ctrl' | 'shift' | 'alt')[];
  axis: AlignAxis;
  label: string;
}

const DISTRIBUTE_COMBOS: DistributeCombo[] = [
  { key: 'h', modifiers: ['alt', 'ctrl'], axis: 'horizontal', label: 'Distribute horizontal' },
  { key: 'v', modifiers: ['alt', 'ctrl'], axis: 'vertical',   label: 'Distribute vertical' },
];

export function useSelectionShortcuts(doc: WorkspaceDoc): void {
  useMountEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isTypingInInput()) return;

      const graph = useSceneStore.getState().graph;
      if (!graph) return;

      const { selectedIds, setSelection, clearSelection } = useSelectionStore.getState();
      const ids = [...selectedIds];

      // --- Distribute (Alt+Cmd+H/V) — checked BEFORE align so it wins on H/V.
      for (const combo of DISTRIBUTE_COMBOS) {
        if (matchesShortcut(e, combo)) {
          if (ids.length < 3) return;
          e.preventDefault();
          const deltas = distributeNodes(graph, ids, combo.axis);
          if (deltas.size === 0) return;
          doc
            .atomic(combo.label, () => {
              for (const [id, partial] of deltas) {
                graph.updateComponent(id, 'transform', partial);
              }
            })
            .catch((err) => console.error('Failed to distribute', err));
          return;
        }
      }

      // --- Align (Alt+A/D/W/S/H/V)
      for (const combo of ALIGN_COMBOS) {
        if (matchesShortcut(e, combo)) {
          if (ids.length < 2) return;
          e.preventDefault();
          const deltas = alignNodes(graph, ids, combo.axis, combo.anchor);
          if (deltas.size === 0) return;
          doc
            .atomic(combo.label, () => {
              for (const [id, partial] of deltas) {
                graph.updateComponent(id, 'transform', partial);
              }
            })
            .catch((err) => console.error('Failed to align', err));
          return;
        }
      }

      // --- Cmd/Ctrl+A — select all in current scope.
      if (matchesShortcut(e, { key: 'a', modifiers: ['ctrl'] })) {
        e.preventDefault();
        const scope = currentScopeChildren(graph, selectedIds);
        setSelection(scope);
        return;
      }

      // --- Tab / Shift+Tab — cycle sibling (single selection only).
      if (isKey(e, 'tab') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (selectedIds.size !== 1) return;
        e.preventDefault();
        const [only] = ids;
        const next = e.shiftKey ? prevSibling(graph, only) : nextSibling(graph, only);
        if (next.length > 0) setSelection(next);
        return;
      }

      // --- Escape — parent-bubble or clear (selection navigation only; tool
      // reset is handled separately by `useToolShortcuts`).
      if (isKey(e, 'escape') && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        if (selectedIds.size === 0) return;
        const target = uniqueParentOrClear(graph, ids);
        if (target.length > 0) setSelection(target);
        else clearSelection();
        return;
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });
}
