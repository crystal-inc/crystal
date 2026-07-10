import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes, requireGraph } from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { isMixed, reduceToMixed } from '@/features/editor/core/utils/mixed';
import { BLACK, equalStroke, type Paint, type Stroke } from '@repo/paint';

const EMPTY_STROKES: readonly Stroke[] = [];

/**
 * Two stroke LISTS are equal when they're the same length and every slot is
 * `equalStroke` (which ignores `referenceId`, like `equalFill`). See `useFill`
 * for why the reference handle must be excluded from the MIXED decision.
 */
const sameStrokeList = (a: readonly Stroke[], b: readonly Stroke[]): boolean =>
  a.length === b.length && a.every((s, i) => equalStroke(s, b[i]!));

/**
 * Reactive stroke bindings for a selection. Mirrors `useFill` exactly — every
 * mutator fans out across `ids` via `useImperativeEdit`, and `strokes` is the
 * selection's COMMON stroke list or `[]` when `mixed` (the whole-section
 * "Mixed" state). Collapse seeds the surviving stroke's `width` / `position`
 * from the first existing stroke so a color pick doesn't also reset geometry.
 */
export function useStroke(ids: readonly string[]) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const edit = useImperativeEdit(ids);
  const nodes = useSceneNodes(ids);

  const strokesOrMixed = useMemo(
    () =>
      reduceToMixed<readonly Stroke[]>(
        nodes.map((n) => n.components.strokes?.strokes ?? EMPTY_STROKES),
        EMPTY_STROKES,
        sameStrokeList,
      ),
    [nodes],
  );
  const mixed = isMixed(strokesOrMixed);
  const strokes = mixed ? EMPTY_STROKES : strokesOrMixed;

  const writeUpdate = (label: string, index: number, patch: Partial<Stroke>) =>
    edit(label, (id) => updateItem(id, 'strokes', index, patch));

  /** Remove every stroke on `id` (high→low so indices stay valid mid-loop). */
  const clearStrokesOn = (id: string) => {
    const count = requireGraph().getNode(id)?.components.strokes?.strokes.length ?? 0;
    for (let i = count - 1; i >= 0; i--) removeItem(id, 'strokes', i);
  };

  // Seed the collapsed stroke's geometry from the first existing stroke across
  // the selection, so collapsing a mixed selection swaps only paint + opacity.
  const seedStroke = useMemo(
    () => nodes.find((n) => n.components.strokes?.strokes.length)?.components.strokes?.strokes[0],
    [nodes],
  );

  const newStroke: Stroke = {
    paint: { type: 'solid', color: { ...BLACK } },
    width: 1,
    opacity: 1,
    position: 'center' as const,
    visible: true,
  };

  return {
    strokes,
    mixed,
    addStroke: () => edit('Add stroke', (id) => insertItem(id, 'strokes', newStroke)),
    removeStroke: (index: number) =>
      edit('Remove stroke', (id) => removeItem(id, 'strokes', index)),
    updateStroke: (index: number, patch: Partial<Stroke>) => {
      writeUpdate(EDIT_LABEL.stroke, index, patch);
    },
    toggleStrokeVisibility: (index: number) => {
      const current = strokes[index];
      if (!current) return;
      writeUpdate(EDIT_LABEL.strokeVisibility, index, { visible: !current.visible });
    },
    /**
     * Collapse a mixed selection to ONE stroke: replace every node's whole
     * stroke list with a single stroke of `paint` + `opacity`, keeping the
     * seed geometry (width / position). Coalesces into one undo entry.
     */
    collapseTo: (paint: Paint, opacity: number) =>
      edit('Replace stroke', (id) => {
        clearStrokesOn(id);
        insertItem(id, 'strokes', {
          paint,
          opacity,
          width: seedStroke?.width ?? 1,
          position: seedStroke?.position ?? 'center',
          visible: true,
        });
      }),
    /** Remove every stroke from every selected node. */
    clearAll: () => edit('Clear strokes', clearStrokesOn),
  };
}
