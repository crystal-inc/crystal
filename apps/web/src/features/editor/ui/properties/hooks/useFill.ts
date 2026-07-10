import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes, requireGraph } from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { isMixed, reduceToMixed } from '@/features/editor/core/utils/mixed';
import { equalFill, type Fill, type Paint } from '@repo/paint';

const EMPTY_FILLS: readonly Fill[] = [];

/**
 * Two fill LISTS are equal when they're the same length and every slot is
 * `equalFill` (which intentionally IGNORES `referenceId` — a lazy per-node
 * handle, not part of the fill's rendered identity). Without that, two nodes
 * with visually identical fills but different handles would read as MIXED.
 */
const sameFillList = (a: readonly Fill[], b: readonly Fill[]): boolean =>
  a.length === b.length && a.every((f, i) => equalFill(f, b[i]!));

/**
 * Reactive fill bindings for a selection.
 *
 * `fills` is the selection's COMMON fill list, or `[]` when the selection is
 * `mixed` (nodes carry different fill lists — the whole-section "Mixed" state).
 * A single selection is never mixed, so this collapses to "the node's fills".
 * Item-level updates (`updateFill(index, …)`) fan out to every selected id;
 * add / remove / collapse / clear also fan out via `useImperativeEdit`, so a
 * multi-selection edit is one live, undo-coalesced write across every node.
 */
export function useFill(ids: readonly string[]) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const edit = useImperativeEdit(ids);
  const nodes = useSceneNodes(ids);

  const fillsOrMixed = useMemo(
    () =>
      reduceToMixed<readonly Fill[]>(
        nodes.map((n) => n.components.fills?.fills ?? EMPTY_FILLS),
        EMPTY_FILLS,
        sameFillList,
      ),
    [nodes],
  );
  const mixed = isMixed(fillsOrMixed);
  const fills = mixed ? EMPTY_FILLS : fillsOrMixed;

  const writeUpdate = (label: string, index: number, patch: Partial<Fill>) =>
    edit(label, (id) => updateItem(id, 'fills', index, patch));

  /** Remove every fill on `id` (high→low so indices stay valid mid-loop). */
  const clearFillsOn = (id: string) => {
    const count = requireGraph().getNode(id)?.components.fills?.fills.length ?? 0;
    for (let i = count - 1; i >= 0; i--) removeItem(id, 'fills', i);
  };

  const newFill: Fill = {
    paint: { type: 'solid', color: { r: 0.851, g: 0.851, b: 0.851, a: 1 } },
    opacity: 1,
    visible: true,
  };

  return {
    fills,
    mixed,
    addFill: () => edit('Add fill', (id) => insertItem(id, 'fills', newFill)),
    removeFill: (index: number) =>
      edit('Remove fill', (id) => removeItem(id, 'fills', index)),
    updateFill: (index: number, patch: Partial<Fill>) => {
      writeUpdate(EDIT_LABEL.fill, index, patch);
    },
    toggleFillVisibility: (index: number) => {
      const current = fills[index];
      if (!current) return;
      writeUpdate(EDIT_LABEL.fillVisibility, index, { visible: !current.visible });
    },
    /**
     * Collapse a mixed selection to ONE paint: replace every node's whole fill
     * list with a single `{ paint, opacity }`. Fans out through `edit`, so the
     * live-drag frames coalesce into one undo entry.
     */
    collapseTo: (paint: Paint, opacity: number) =>
      edit('Replace fill', (id) => {
        clearFillsOn(id);
        insertItem(id, 'fills', { paint, opacity, visible: true });
      }),
    /** Remove every fill from every selected node. */
    clearAll: () => edit('Clear fills', clearFillsOn),
  };
}
