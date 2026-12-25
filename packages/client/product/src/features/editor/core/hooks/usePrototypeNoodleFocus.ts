import { useState } from 'react';
import { nodeSceneTarget } from '@repo/engine/scene';
import { isInputOwnedEvent } from '@repo/shared';
import { useWindowEvent } from '@repo/shared/react';
import { notify } from '@repo/ui-kit/feedback/notify';
import { canEditPrototypeOnCanvas } from '@/features/editor/core/operations/prototype/commitPrototype';
import { removePrototypeInteraction } from '@/features/editor/core/operations/prototype/removePrototypeInteraction';
import type { PrototypeFocus } from '@/features/editor/core/stores/prototypeFocus';
import { usePrototypeFocus } from './usePrototypeFocus';
import { useSceneGraph } from './useSelectedScene';
import { useSelectedIds, useSelectionActions } from './useSelection';
import { useWorkspaceCommand } from './useWorkspaceOperation';

/** Ahead of the canvas's own window listener, which would delete the layer. */
const CAPTURE = { capture: true } as const;

/**
 * Focusing an interaction from the canvas — a noodle or a Back / Close overlay
 * label clicked, or a connection just drawn: the interaction is focused (its
 * row opens in the Prototype tab) and its layer selected. While the canvas
 * focus stands — nothing else refocused and the selection is still exactly
 * that layer — Delete / Backspace removes the interaction instead of the
 * layer, for as long as the key is held. Any other focus (a row opened in the
 * panel) or selection leaves Delete to the layer. This is the canvas, so a
 * locked layer is neither picked nor edited by its noodle; the tab edits it.
 */
export function usePrototypeNoodleFocus(): {
  readonly focused: PrototypeFocus | null;
  focusNoodle(target: PrototypeFocus): void;
} {
  const { focused, focus } = usePrototypeFocus();
  const { select } = useSelectionActions();
  const selectedIds = useSelectedIds();
  const graph = useSceneGraph();
  const command = useWorkspaceCommand();
  // The exact object the canvas put in the shared store: identity tells the
  // canvas's focus from one the panel set since.
  const [noodle, setNoodle] = useState<PrototypeFocus | null>(null);
  const active =
    noodle !== null &&
    focused === noodle &&
    selectedIds.size === 1 &&
    selectedIds.has(noodle.nodeId);
  // The key that removed the last interaction: its repeats are not the layer's.
  const [spentKey, setSpentKey] = useState<string | null>(null);
  const editable = (nodeId: string) => {
    const node = graph?.getNode(nodeId);
    return node !== undefined && canEditPrototypeOnCanvas(graph!, node);
  };

  const focusNoodle = (target: PrototypeFocus) => {
    if (!editable(target.nodeId)) return;
    select(nodeSceneTarget(target.nodeId));
    const next: PrototypeFocus = {
      nodeId: target.nodeId,
      interactionId: target.interactionId,
    };
    focus(next);
    setNoodle(next);
  };

  useWindowEvent(
    'keydown',
    (event) => {
      if (event.repeat && event.key === spentKey) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (spentKey !== null) setSpentKey(null);
      if (!active || (event.key !== 'Delete' && event.key !== 'Backspace'))
        return;
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isInputOwnedEvent(event) ||
        !editable(noodle.nodeId)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      setSpentKey(event.key);
      focus(null);
      setNoodle(null);
      void command((context) =>
        removePrototypeInteraction(noodle, context),
      ).then((result) => {
        if (!result.ok)
          notify(result.error?.message ?? 'Not removed.', {
            severity: 'error',
          });
      });
    },
    active || spentKey !== null,
    CAPTURE,
  );

  return { focused, focusNoodle };
}
