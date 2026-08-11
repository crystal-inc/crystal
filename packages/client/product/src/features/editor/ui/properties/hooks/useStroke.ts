import {
  expandSideValue,
  perSideValue,
  sideValueAt,
  uniformValue,
  withSideValue,
  type Side,
} from '@repo/shared';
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
import { BLACK, equalStroke, type Paint, type Stroke } from '@repo/paint';
import { supportsPerSideStroke } from '@repo/engine/scene';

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
  const updateItem = useSceneStore((s) => s.updateCollectionItem);
  const editImperative = useImperativeEdit(ids);
  const editPatch = useEditSelection(ids);
  const { nodes, itemsById } = useInstanceCollections(ids, 'strokes');

  const strokesOrMixed = useMemo(
    () =>
      reduceToMixed<readonly Stroke[]>(
        nodes.map((n) => itemsById.get(n.id) ?? EMPTY_STROKES),
        EMPTY_STROKES,
        sameStrokeList,
      ),
    [itemsById, nodes],
  );
  const mixed = isMixed(strokesOrMixed);
  const strokes = mixed ? EMPTY_STROKES : strokesOrMixed;

  // Per-side (independent top/right/bottom/left) stroke width is rect-only —
  // gate exactly like `useCornerRadius.supportsPerCorner`, through the engine's
  // policy (never on `node.type` here). A mixed / empty selection reports false.
  const supportsPerSide = nodes.length > 0 && nodes.every(supportsPerSideStroke);

  /** Full `strokes` component for `id` with item `index` patched (replace
   *  semantics), or `undefined` to skip. Reads the COMMITTED node — see
   *  `useFill.patchItem` for why the base must be the pristine committed list. */
  const patchItem = (
    id: string,
    index: number,
    patch: Partial<Stroke>,
  ): { strokes: { strokes: Stroke[] } } | undefined => {
    const cur = itemsById.get(id);
    if (!cur || !cur[index]) return undefined;
    const current = cur[index];
    const updated = { ...current, ...patch };
    if (equalStroke(current, updated)) return undefined;
    const next = cur.map((s, i) => (i === index ? updated : s));
    return { strokes: { strokes: next } };
  };

  const writeUpdate = (label: string, index: number, patch: Partial<Stroke>) =>
    editPatch(label, (id) => patchItem(id, index, patch));

  /** Remove every stroke on `id` (high→low so indices stay valid mid-loop). */
  const clearStrokesOn = (id: string) => {
    if (
      materializeInstanceCollectionOverride(requireGraph(), id, 'strokes', [])
    )
      return;
    const count =
      requireGraph().getNode(id)?.components.strokes?.strokes.length ?? 0;
    for (let i = count - 1; i >= 0; i--) removeItem(id, 'strokes', i);
  };

  // Seed the collapsed stroke's geometry from the first existing stroke across
  // the selection, so collapsing a mixed selection swaps only paint + opacity.
  const seedStroke = useMemo(
    () =>
      nodes
        .map((n) => itemsById.get(n.id)?.[0])
        .find((stroke) => stroke !== undefined),
    [itemsById, nodes],
  );

  const newStroke: Stroke = {
    paint: { type: 'solid', color: { ...BLACK } },
    weight: uniformValue(1),
    opacity: 1,
    position: 'center' as const,
    visible: true,
  };

  return {
    strokes,
    mixed,
    /** Whether the selection supports per-side (top/right/bottom/left) stroke
     *  width. Rect-only — `false` for any non-rect or mixed selection, so the
     *  panel hides the per-side toggle + grid. */
    supportsPerSide,
    addStroke: () =>
      editImperative('Add stroke', (id) => {
        const inherited = itemsById.get(id) ?? EMPTY_STROKES;
        if (
          materializeInstanceCollectionOverride(requireGraph(), id, 'strokes', [
            ...inherited,
            newStroke,
          ])
        )
          return;
        insertItem(id, 'strokes', newStroke);
      }),
    removeStroke: (index: number) =>
      editImperative('Remove stroke', (id) => {
        const inherited = itemsById.get(id) ?? EMPTY_STROKES;
        if (
          materializeInstanceCollectionOverride(
            requireGraph(),
            id,
            'strokes',
            inherited.filter((_, itemIndex) => itemIndex !== index),
          )
        )
          return;
        removeItem(id, 'strokes', index);
      }),
    updateStroke: (index: number, patch: Partial<Stroke>) => {
      writeUpdate(EDIT_LABEL.stroke, index, patch);
    },
    /** Set ONE edge's width, preserving the other three (auto-expands a uniform
     *  weight to per-side first). Reads the committed common stroke weight, then
     *  writes through the same gesture-patch path as `updateStroke` — a drag
     *  previews on the overlay and the whole edit lands as one atomic. */
    setStrokeSide: (index: number, side: Side, value: number) => {
      const cur = strokes[index];
      if (!cur) return;
      writeUpdate(EDIT_LABEL.stroke, index, {
        weight: withSideValue(cur.weight, side, value),
      });
    },
    /** Toggle the width between uniform and per-side. Per-side → collapse to a
     *  UNIFORM of the `top` edge (mirrors `useCornerRadius.toggleMode` folding to
     *  top side); uniform → per-side (all four sides = the current
     *  value). A one-click button (never dragged), so it uses the discrete
     *  `useImperativeEdit` fan-out — one atomic per click. */
    toggleStrokeWeightMode: (index: number) => {
      const cur = strokes[index];
      if (!cur) return;
      editImperative(EDIT_LABEL.strokeWeightMode, (id) => {
        const inherited = itemsById.get(id);
        const current = inherited?.[index];
        if (!inherited || !current) return;
        const weight =
          current.weight.kind === 'per-side'
            ? uniformValue(sideValueAt(current.weight, 'top'))
            : perSideValue(expandSideValue(current.weight));
        if (
          materializeInstanceCollectionOverride(
            requireGraph(),
            id,
            'strokes',
            inherited.map((stroke, itemIndex) =>
              itemIndex === index ? { ...stroke, weight } : stroke,
            ),
          )
        )
          return;
        updateItem(id, 'strokes', index, { weight });
      });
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
              weight: seedStroke?.weight ?? uniformValue(1),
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
