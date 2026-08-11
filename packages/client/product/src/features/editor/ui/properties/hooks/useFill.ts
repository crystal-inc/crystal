import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useInstanceCollections } from '@/features/editor/ui/properties/hooks/useInstanceCollections';
import { isMixed, reduceToMixed } from '@/features/editor/core/utils/mixed';
import { equalFill, type Fill, type Paint } from '@repo/paint';
import { generateId } from '@repo/shared';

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
 *
 * All updates use semantic collection intents. Scrubs preview a whole effective
 * collection and commit once; discrete length changes use the same policy and
 * transaction path.
 */
export function useFill(ids: readonly string[]) {
  const edit = useEditSelection(ids);
  const { nodes, itemsById, itemIdsById } = useInstanceCollections(
    ids,
    'fills',
  );
  const collapseItemIds = useMemo(
    () => new Map(nodes.map((node) => [node.id, generateId()])),
    [nodes],
  );

  const fillsOrMixed = useMemo(
    () =>
      reduceToMixed<readonly Fill[]>(
        nodes.map((n) => itemsById.get(n.id) ?? EMPTY_FILLS),
        EMPTY_FILLS,
        sameFillList,
      ),
    [itemsById, nodes],
  );
  const mixed = isMixed(fillsOrMixed);
  const fills = mixed ? EMPTY_FILLS : fillsOrMixed;

  const writeUpdate = (label: string, index: number, patch: Partial<Fill>) =>
    edit(label, (id) => {
      const itemId = itemIdsById.get(id)?.[index];
      return itemId === undefined
        ? undefined
        : {
            kind: 'update-collection-item',
            target: { kind: 'node', nodeId: id },
            collection: 'fills',
            itemId,
            itemIndex: index,
            changes: patch,
          };
    });

  const newFill: Fill = {
    paint: { type: 'solid', color: { r: 0.851, g: 0.851, b: 0.851, a: 1 } },
    opacity: 1,
    visible: true,
  };

  return {
    fills,
    mixed,
    addFill: () =>
      edit('Add fill', (id) => ({
        kind: 'insert-collection-item',
        target: { kind: 'node', nodeId: id },
        collection: 'fills',
        itemId: generateId(),
        item: newFill,
      })),
    removeFill: (index: number) =>
      edit('Remove fill', (id) => {
        const itemId = itemIdsById.get(id)?.[index];
        return itemId === undefined
          ? undefined
          : {
              kind: 'remove-collection-item',
              target: { kind: 'node', nodeId: id },
              collection: 'fills',
              itemId,
              itemIndex: index,
            };
      }),
    updateFill: (index: number, patch: Partial<Fill>) => {
      writeUpdate(EDIT_LABEL.fill, index, patch);
    },
    toggleFillVisibility: (index: number) => {
      const current = fills[index];
      if (!current) return;
      writeUpdate(EDIT_LABEL.fillVisibility, index, {
        visible: !current.visible,
      });
    },
    /**
     * Collapse a mixed selection to ONE paint: replace every node's whole fill
     * list with a single `{ paint, opacity }`. Routes through the gesture patch
     * path, so the Mixed-picker DRAG previews live and lands as one undo entry,
     * while the one-click "Replace mixed fills" button is a single discrete atomic.
     */
    collapseTo: (paint: Paint, opacity: number) =>
      edit('Replace fill', (id) => ({
        kind: 'replace-collection',
        target: { kind: 'node', nodeId: id },
        collection: 'fills',
        items: [
          {
            referenceId: collapseItemIds.get(id)!,
            paint,
            opacity,
            visible: true,
          },
        ],
      })),
    /** Remove every fill from every selected node. */
    clearAll: () =>
      edit('Clear fills', (id) => ({
        kind: 'replace-collection',
        target: { kind: 'node', nodeId: id },
        collection: 'fills',
        items: [],
      })),
  };
}
