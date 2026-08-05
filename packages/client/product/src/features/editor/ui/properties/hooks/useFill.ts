import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import {
  useSceneStore,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useInstanceCollections } from '@/features/editor/ui/properties/hooks/useInstanceCollections';
import { isMixed, reduceToMixed } from '@/features/editor/core/utils/mixed';
import { materializeInstanceCollectionOverride } from '@repo/engine/scene';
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
 *
 * Two write paths, split by whether the edit is DRAGGED:
 * - **SCRUB / drag** (`updateFill`, `toggleFillVisibility`, `collapseTo` — the
 *   opacity scrub AND the color-picker drag reach `updateFill`/`collapseTo`
 *   every frame) → `useEditSelection`, which emits a FULL `fills` component patch
 *   per node through the live-edit session. During an interaction the patch PREVIEWS on the
 *   `LocalScene` overlay (committed graph pristine) and the whole drag lands as
 *   ONE undo entry on release; a one-shot call with no active gesture is a single
 *   discrete atomic.
 * - **DISCRETE structural** (`addFill`, `removeFill`, `clearAll` — one-shot
 *   collection length changes, never dragged) → `useImperativeEdit`.
 */
export function useFill(ids: readonly string[]) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const editImperative = useImperativeEdit(ids);
  const editPatch = useEditSelection(ids);
  const { nodes, itemsById } = useInstanceCollections(ids, 'fills');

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

  /**
   * Build the FULL `fills` component for `id` with item `index` patched
   * (replace-semantics), or `undefined` to skip a node that has no such fill.
   * Reads the COMMITTED node — pristine during a preview — so each frame's
   * override is ABSOLUTE (committed base + this frame's patch), never
   * incremental; `LocalScene.override` replaces the fills component wholesale.
   */
  const patchItem = (
    id: string,
    index: number,
    patch: Partial<Fill>,
  ): { fills: { fills: Fill[] } } | undefined => {
    const cur = itemsById.get(id);
    if (!cur || !cur[index]) return undefined;
    const current = cur[index];
    const updated = { ...current, ...patch };
    if (equalFill(current, updated)) return undefined;
    const next = cur.map((f, i) => (i === index ? updated : f));
    return { fills: { fills: next } };
  };

  const writeUpdate = (label: string, index: number, patch: Partial<Fill>) =>
    editPatch(label, (id) => patchItem(id, index, patch));

  /** Remove every fill on `id` (high→low so indices stay valid mid-loop). */
  const clearFillsOn = (id: string) => {
    if (materializeInstanceCollectionOverride(requireGraph(), id, 'fills', []))
      return;
    const count =
      requireGraph().getNode(id)?.components.fills?.fills.length ?? 0;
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
    addFill: () =>
      editImperative('Add fill', (id) => {
        const inherited = itemsById.get(id) ?? EMPTY_FILLS;
        if (
          materializeInstanceCollectionOverride(requireGraph(), id, 'fills', [
            ...inherited,
            newFill,
          ])
        )
          return;
        insertItem(id, 'fills', newFill);
      }),
    removeFill: (index: number) =>
      editImperative('Remove fill', (id) => {
        const inherited = itemsById.get(id) ?? EMPTY_FILLS;
        if (
          materializeInstanceCollectionOverride(
            requireGraph(),
            id,
            'fills',
            inherited.filter((_, itemIndex) => itemIndex !== index),
          )
        )
          return;
        removeItem(id, 'fills', index);
      }),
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
     * list with a single `{ paint, opacity }`. Routes through the gesture patch
     * path, so the Mixed-picker DRAG previews live and lands as one undo entry,
     * while the one-click "Replace mixed fills" button is a single discrete atomic.
     */
    collapseTo: (paint: Paint, opacity: number) =>
      editPatch('Replace fill', () => ({
        fills: { fills: [{ paint, opacity, visible: true }] },
      })),
    /** Remove every fill from every selected node. */
    clearAll: () => editImperative('Clear fills', clearFillsOn),
  };
}
