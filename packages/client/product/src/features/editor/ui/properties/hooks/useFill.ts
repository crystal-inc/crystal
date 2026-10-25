import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useInstanceCollections } from '@/features/editor/ui/properties/hooks/useInstanceCollections';
import {
  MIXED,
  reduceToMixed,
  isMixed,
} from '@/features/editor/core/utils/mixed';
import { type Fill, type Paint } from '@repo/paint';
import { generateId } from '@repo/shared';
import { sceneTargetKey, type ResolvedSceneTarget } from '@repo/engine/scene';
import { equalFillLists } from '@/features/editor/core/text/readTextScopeFills';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { readTextRangeFills, createDefaultShapeFill } from '@repo/engine/nodes';

const EMPTY_FILLS: readonly Fill[] = [];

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
export function useFill(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const {
    itemsByTarget,
    itemId: getItemId,
    collapseId,
  } = useInstanceCollections(targets, 'fills');
  const effectiveFills = ({ target, node }: ResolvedSceneTarget) => {
    const defaults = itemsByTarget.get(sceneTargetKey(target)) ?? EMPTY_FILLS;
    return node.components.text
      ? (readTextRangeFills(node.components.text.doc, defaults) ?? MIXED)
      : defaults;
  };
  const textIntent = (
    resolved: ResolvedSceneTarget,
    update: (items: readonly Fill[]) => readonly Fill[],
  ) => {
    const current = effectiveFills(resolved);
    return createSetPropertyIntent(
      resolved.target,
      { kind: 'text-field', field: 'fills' },
      [...update(isMixed(current) ? EMPTY_FILLS : current)],
    );
  };
  const fillsOrMixed = reduceToMixed(
    targets.map(effectiveFills),
    EMPTY_FILLS,
    equalFillLists,
  );
  const mixed = isMixed(fillsOrMixed);
  const fills = mixed ? EMPTY_FILLS : fillsOrMixed;

  const writeUpdate = (label: string, index: number, patch: Partial<Fill>) =>
    edit(label, (resolved) => {
      const { target, node } = resolved;
      if (node.components.text)
        return textIntent(resolved, (items) =>
          items.map((item, position) =>
            position === index ? { ...item, ...patch } : item,
          ),
        );
      const key = sceneTargetKey(target);
      const itemId = getItemId(key, index);
      return itemId === undefined
        ? undefined
        : {
            kind: 'update-collection-item',
            target,
            collection: 'fills',
            itemId,
            itemIndex: index,
            changes: patch,
          };
    });

  const newFill: Fill = createDefaultShapeFill();

  return {
    fills,
    mixed,
    addFill: () =>
      edit('Add fill', (resolved) =>
        resolved.node.components.text
          ? textIntent(resolved, (items) => [...items, newFill])
          : {
              target: resolved.target,
              kind: 'insert-collection-item',
              collection: 'fills',
              itemId: generateId(),
              item: newFill,
            },
      ),
    removeFill: (index: number) =>
      edit('Remove fill', (resolved) => {
        const { target, node } = resolved;
        if (node.components.text)
          return textIntent(resolved, (items) =>
            items.filter((_, position) => position !== index),
          );
        const itemId = getItemId(sceneTargetKey(target), index);
        return itemId === undefined
          ? undefined
          : {
              kind: 'remove-collection-item',
              target,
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
      edit('Replace fill', (resolved) =>
        resolved.node.components.text
          ? textIntent(resolved, () => [{ paint, opacity, visible: true }])
          : {
              target: resolved.target,
              kind: 'replace-collection',
              collection: 'fills',
              items: [
                {
                  referenceId: collapseId(sceneTargetKey(resolved.target)),
                  paint,
                  opacity,
                  visible: true,
                },
              ],
            },
      ),
    /** Remove every fill from every selected node. */
    clearAll: () =>
      edit('Clear fills', (resolved) =>
        resolved.node.components.text
          ? textIntent(resolved, () => [])
          : {
              target: resolved.target,
              kind: 'replace-collection',
              collection: 'fills',
              items: [],
            },
      ),
  };
}
