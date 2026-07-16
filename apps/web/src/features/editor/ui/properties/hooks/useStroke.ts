import { useMemo } from 'react';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes, requireGraph } from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { isMixed, reduceToMixed } from '@/features/editor/core/utils/mixed';
import { BLACK, equalStroke, uniformStrokeWeight, type Paint, type Stroke } from '@repo/paint';

const EMPTY_STROKES: readonly Stroke[] = [];

/**
 * Two stroke LISTS are equal when they're the same length and every slot is
 * `equalStroke` (which ignores `referenceId`, like `equalFill`). See `useFill`
 * for why the reference handle must be excluded from the MIXED decision.
 */
const sameStrokeList = (a: readonly Stroke[], b: readonly Stroke[]): boolean =>
  a.length === b.length && a.every((s, i) => equalStroke(s, b[i]!));

/**
 * Reactive stroke bindings for a selection. Mirrors `useFill` exactly — `strokes`
 * is the selection's COMMON stroke list or `[]` when `mixed` (the whole-section
 * "Mixed" state). Same scrub-vs-discrete write split as `useFill`: item updates
 * (`updateStroke` — width / dash / color scrub + position / blend / dash-style
 * selects), `toggleStrokeVisibility`, and `collapseTo` route through the gesture
 * patch path (`useEditSelection` → LocalScene preview → one undo entry on
 * release); `addStroke` / `removeStroke` / `clearAll` stay discrete
 * (`useImperativeEdit`). Collapse seeds the surviving stroke's `width` /
 * `position` from the first existing stroke so a color pick doesn't also reset
 * geometry.
 */
export function useStroke(ids: readonly string[]) {
  const insertItem = useSceneStore((s) => s.insertCollectionItem);
  const removeItem = useSceneStore((s) => s.removeCollectionItem);
  const editImperative = useImperativeEdit(ids);
  const editPatch = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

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

  /** Full `strokes` component for `id` with item `index` patched (replace
   *  semantics), or `undefined` to skip. Reads the COMMITTED node — see
   *  `useFill.patchItem` for why the base must be the pristine committed list. */
  const patchItem = (
    id: string,
    index: number,
    patch: Partial<Stroke>,
  ): { strokes: { strokes: Stroke[] } } | undefined => {
    const cur = nodeById.get(id)?.components.strokes?.strokes;
    if (!cur || !cur[index]) return undefined;
    const next = cur.map((s, i) => (i === index ? { ...s, ...patch } : s));
    return { strokes: { strokes: next } };
  };

  const writeUpdate = (label: string, index: number, patch: Partial<Stroke>) =>
    editPatch(label, (id) => patchItem(id, index, patch));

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
    weight: uniformStrokeWeight(1),
    opacity: 1,
    position: 'center' as const,
    visible: true,
  };

  return {
    strokes,
    mixed,
    addStroke: () => editImperative('Add stroke', (id) => insertItem(id, 'strokes', newStroke)),
    removeStroke: (index: number) =>
      editImperative('Remove stroke', (id) => removeItem(id, 'strokes', index)),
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
     * stroke list with a single stroke of `paint` + `opacity`, keeping the seed
     * geometry (width / position). Gesture patch path — the Mixed-picker drag
     * previews live, the one-click button is a single discrete atomic.
     */
    collapseTo: (paint: Paint, opacity: number) =>
      editPatch('Replace stroke', () => ({
        strokes: {
          strokes: [
            {
              paint,
              opacity,
              weight: seedStroke?.weight ?? uniformStrokeWeight(1),
              position: seedStroke?.position ?? 'center',
              visible: true,
            },
          ],
        },
      })),
    /** Remove every stroke from every selected node. */
    clearAll: () => editImperative('Clear strokes', clearStrokesOn),
  };
}
