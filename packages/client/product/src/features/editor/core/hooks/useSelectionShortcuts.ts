import { isInputOwnedEvent } from '@repo/shared';
import { getCurrentDoc } from '../engine/currentDoc';
import { isWorkspaceEditable } from '../workspace/workspaceEditAuthority';
/**
 * Global keyboard shortcuts for selection-driven actions:
 *
 *   align/distribute combos (Alt+A/D/W/S/H/V, Alt+Cmd+H/V)
 *   Cmd/Ctrl+A, select all in current scope
 *   Tab / Shift+Tab, cycle to next/previous sibling (single selection)
 *   Enter / Shift+Enter, select the children / the parent of the selection
 *
 * Every shortcut is gated on `!isInputOwnedEvent(e)` so typing in property /
 * layers / tokens fields doesn't accidentally re-align the canvas.
 *
 * Mounted ONCE at the editor root (alongside `useUndoKeyboard`).
 */

import type { CanvasStateBinding } from '../engine/canvasStateBinding';
import { useCallback } from 'react';
import { useKeyDown } from '@repo/shared/react';
import {
  canAlignNodes,
  canDistributeNodes,
  type AlignAxis,
  type AlignAnchor,
} from '@repo/engine/operations';
import { nodeSceneTargets } from '@repo/engine/scene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  matchesShortcut,
  isKey,
  type ModifierKey,
} from '@/shared/utils/keyboard';
import {
  alignFromSelection,
  distributeFromSelection,
} from '@/features/editor/core/operations/interactive';
import {
  childrenOfSelection,
  currentScopeChildren,
  nextSibling,
  parentsOfSelection,
  prevSibling,
} from '@/features/editor/core/utils/selectionNavigation';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';

interface AlignCombo {
  key: string;
  modifiers: ModifierKey[];
  axis: AlignAxis;
  anchor: AlignAnchor;
  label: string;
}

const ALIGN_COMBOS: AlignCombo[] = [
  {
    key: 'a',
    modifiers: ['alt'],
    axis: 'horizontal',
    anchor: 'start',
    label: 'Align left',
  },
  {
    key: 'd',
    modifiers: ['alt'],
    axis: 'horizontal',
    anchor: 'end',
    label: 'Align right',
  },
  {
    key: 'w',
    modifiers: ['alt'],
    axis: 'vertical',
    anchor: 'start',
    label: 'Align top',
  },
  {
    key: 's',
    modifiers: ['alt'],
    axis: 'vertical',
    anchor: 'end',
    label: 'Align bottom',
  },
  {
    key: 'h',
    modifiers: ['alt'],
    axis: 'horizontal',
    anchor: 'center',
    label: 'Align center H',
  },
  {
    key: 'v',
    modifiers: ['alt'],
    axis: 'vertical',
    anchor: 'center',
    label: 'Align center V',
  },
];

interface DistributeCombo {
  key: string;
  modifiers: ModifierKey[];
  axis: AlignAxis;
  label: string;
}

const DISTRIBUTE_COMBOS: DistributeCombo[] = [
  {
    key: 'h',
    modifiers: ['alt', 'ctrl'],
    axis: 'horizontal',
    label: 'Distribute horizontal',
  },
  {
    key: 'v',
    modifiers: ['alt', 'ctrl'],
    axis: 'vertical',
    label: 'Distribute vertical',
  },
];

/** Existing selection shortcuts against the accepted view target. */
export function handleSelectionShortcut(
  e: KeyboardEvent,
  binding?: CanvasStateBinding,
): void {
  if ((binding && !binding.isCurrent()) || isInputOwnedEvent(e)) return;

  const graph = binding ? binding.getGraph() : useSceneStore.getState().graph;
  if (!graph) return;

  const { selection, setSelection } = (
    binding?.state.selection ?? useSelectionStore
  ).getState();
  const context = binding
    ? { doc: binding.document, page: binding.getPage(), graph }
    : undefined;
  const selectedIds = sceneSelectionNodeIds(selection);
  const ids = [...selectedIds];

  // --- Distribute (Alt+Cmd+H/V): checked BEFORE align so it wins on H/V.
  for (const combo of DISTRIBUTE_COMBOS) {
    if (matchesShortcut(e, combo)) {
      if (
        !canDistributeNodes(graph, ids) ||
        !isWorkspaceEditable(binding?.document ?? getCurrentDoc())
      )
        return;
      e.preventDefault();
      void distributeFromSelection(combo.axis, context, selection);
      return;
    }
  }

  // --- Align (Alt+A/D/W/S/H/V)
  for (const combo of ALIGN_COMBOS) {
    if (matchesShortcut(e, combo)) {
      if (
        !canAlignNodes(graph, ids) ||
        !isWorkspaceEditable(binding?.document ?? getCurrentDoc())
      )
        return;
      e.preventDefault();
      void alignFromSelection(combo.axis, combo.anchor, context, selection);
      return;
    }
  }

  // --- Cmd/Ctrl+A: select all in current scope.
  if (matchesShortcut(e, { key: 'a', modifiers: ['ctrl'] })) {
    e.preventDefault();
    const scope = currentScopeChildren(graph, selectedIds);
    setSelection(nodeSceneTargets(scope));
    return;
  }

  // --- Tab / Shift+Tab: cycle sibling (single selection only).
  if (isKey(e, 'tab') && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (!canvasOwnsFocus()) return;
    if (selectedIds.size !== 1) return;
    e.preventDefault();
    const [only] = ids;
    const next = e.shiftKey
      ? prevSibling(graph, only)
      : nextSibling(graph, only);
    if (next.length > 0) setSelection(nodeSceneTargets(next));
    return;
  }

  // --- Enter / Shift+Enter: select the children / the parent. A layer with
  // nothing to descend into leaves Enter unconsumed, so the canvas still
  // starts text editing on a selected text layer.
  if (isKey(e, 'enter') && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (!canvasOwnsFocus()) return;
    const next = e.shiftKey
      ? parentsOfSelection(graph, selectedIds)
      : childrenOfSelection(graph, selectedIds);
    if (next.length === 0) return;
    e.preventDefault();
    setSelection(nodeSceneTargets(next));
    return;
  }
}

/**
 * Focused inspector controls keep native keyboard behaviour (Tab moves focus,
 * Enter activates). Canvas surfaces, the public spatial mirror and layer rows
 * leave the key to selection navigation.
 */
function canvasOwnsFocus(): boolean {
  const focused = document.activeElement;
  return (
    !focused ||
    focused === document.body ||
    focused.tagName === 'CANVAS' ||
    focused.getAttribute('role') === 'treeitem' ||
    !!focused.closest('[data-canvas-accessibility-root]')
  );
}

export function useSelectionShortcuts(
  isCurrent: () => boolean = () => true,
): void {
  useKeyDown(
    useCallback(
      (event: KeyboardEvent) => {
        if (isCurrent()) handleSelectionShortcut(event);
      },
      [isCurrent],
    ),
  );
}
