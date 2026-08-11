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
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useInstanceCollections } from '@/features/editor/ui/properties/hooks/useInstanceCollections';
import { isMixed, reduceToMixed } from '@/features/editor/core/utils/mixed';
import { BLACK, equalStroke, type Paint, type Stroke } from '@repo/paint';
import {
  sceneTargetKey,
  supportsPerSideStroke,
  type ResolvedSceneTarget,
} from '@repo/engine/scene';
import { generateId } from '@repo/shared';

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
 * "Mixed" state). Every item and structural edit is a semantic collection
 * intent. Scrubs preview on LocalScene and commit once; discrete edits use the
 * same transaction path. Collapse preserves the seed stroke's geometry.
 */
export function useStroke(targets: readonly ResolvedSceneTarget[]) {
  const edit = useEditSelection(targets);
  const { nodes, itemsByTarget, itemIdsByTarget } = useInstanceCollections(
    targets,
    'strokes',
  );
  const collapseItemIds = useMemo(
    () =>
      new Map(
        targets.map(({ target }) => [sceneTargetKey(target), generateId()]),
      ),
    [targets],
  );

  const strokesOrMixed = useMemo(
    () =>
      reduceToMixed<readonly Stroke[]>(
        targets.map(
          ({ target }) =>
            itemsByTarget.get(sceneTargetKey(target)) ?? EMPTY_STROKES,
        ),
        EMPTY_STROKES,
        sameStrokeList,
      ),
    [itemsByTarget, targets],
  );
  const mixed = isMixed(strokesOrMixed);
  const strokes = mixed ? EMPTY_STROKES : strokesOrMixed;

  // Per-side (independent top/right/bottom/left) stroke width is rect-only —
  // gate exactly like `useCornerRadius.supportsPerCorner`, through the engine's
  // policy (never on `node.type` here). A mixed / empty selection reports false.
  const supportsPerSide =
    nodes.length > 0 && nodes.every(supportsPerSideStroke);

  const writeUpdate = (label: string, index: number, patch: Partial<Stroke>) =>
    edit(label, ({ target }) => {
      const itemId = itemIdsByTarget.get(sceneTargetKey(target))?.[index];
      return itemId === undefined
        ? undefined
        : {
            kind: 'update-collection-item',
            target,
            collection: 'strokes',
            itemId,
            itemIndex: index,
            changes: patch,
          };
    });

  // Seed the collapsed stroke's geometry from the first existing stroke across
  // the selection, so collapsing a mixed selection swaps only paint + opacity.
  const seedStroke = useMemo(
    () =>
      targets
        .map(({ target }) => itemsByTarget.get(sceneTargetKey(target))?.[0])
        .find((stroke) => stroke !== undefined),
    [itemsByTarget, targets],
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
      edit('Add stroke', ({ target }) => ({
        kind: 'insert-collection-item',
        target,
        collection: 'strokes',
        itemId: generateId(),
        item: newStroke,
      })),
    removeStroke: (index: number) =>
      edit('Remove stroke', ({ target }) => {
        const itemId = itemIdsByTarget.get(sceneTargetKey(target))?.[index];
        return itemId === undefined
          ? undefined
          : {
              kind: 'remove-collection-item',
              target,
              collection: 'strokes',
              itemId,
              itemIndex: index,
            };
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
     *  value). A one-click button is one semantic atomic. */
    toggleStrokeWeightMode: (index: number) => {
      const cur = strokes[index];
      if (!cur) return;
      edit(EDIT_LABEL.strokeWeightMode, ({ target }) => {
        const key = sceneTargetKey(target);
        const inherited = itemsByTarget.get(key);
        const current = inherited?.[index];
        const itemId = itemIdsByTarget.get(key)?.[index];
        if (!inherited || !current || itemId === undefined) return undefined;
        const weight =
          current.weight.kind === 'per-side'
            ? uniformValue(sideValueAt(current.weight, 'top'))
            : perSideValue(expandSideValue(current.weight));
        return {
          kind: 'update-collection-item',
          target,
          collection: 'strokes',
          itemId,
          itemIndex: index,
          changes: { weight },
        };
      });
    },
    toggleStrokeVisibility: (index: number) => {
      const current = strokes[index];
      if (!current) return;
      writeUpdate(EDIT_LABEL.strokeVisibility, index, {
        visible: !current.visible,
      });
    },
    /**
     * Collapse a mixed selection to ONE stroke: replace every node's whole
     * stroke list with a single stroke of `paint` + `opacity`, keeping the seed
     * geometry (width / position). Gesture patch path — the Mixed-picker drag
     * previews live, the one-click button is a single discrete atomic.
     */
    collapseTo: (paint: Paint, opacity: number) =>
      edit('Replace stroke', ({ target }) => ({
        kind: 'replace-collection',
        target,
        collection: 'strokes',
        items: [
          {
            referenceId: collapseItemIds.get(sceneTargetKey(target))!,
            paint,
            opacity,
            weight: seedStroke?.weight ?? uniformValue(1),
            position: seedStroke?.position ?? 'center',
            visible: true,
          },
        ],
      })),
    /** Remove every stroke from every selected node. */
    clearAll: () =>
      edit('Clear strokes', ({ target }) => ({
        kind: 'replace-collection',
        target,
        collection: 'strokes',
        items: [],
      })),
  };
}
