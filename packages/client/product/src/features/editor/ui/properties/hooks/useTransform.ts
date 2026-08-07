import {
  flipTransform,
  computeCombinedPositionBounds,
  getParentWorldOffset,
  invertAffine,
  mapAffineVector,
  nodeWorldAffine,
  type FlipAxis,
  type Point,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode, TransformComponent } from '@repo/engine/nodes';
import type { NodeLiveEditIntent } from '@repo/renderer';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneNodes, requireGraph } from '@/features/editor/core/stores/scene';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import { getNodePanelPosition } from '@/features/editor/ui/properties/utils/nodePanelPosition';

function worldDeltaToParentLocal(
  graph: SceneGraphLike,
  node: BaseNode,
  delta: Point,
): Point {
  if (!node.parentId) return delta;
  return mapAffineVector(
    invertAffine(nodeWorldAffine(graph, node.parentId)),
    delta,
  );
}

/**
 * Reactive transform bindings for a selection.
 *
 * Every write — single or multi, scrub or typed — produces per-id FULL-transform
 * component PATCHES and hands them to the live-edit binding (`useLiveEditSession().write`):
 * a scrub-drag previews each patch on the presence overlay every frame and
 * collapses to ONE labeled undo entry on release (pause-proof); a typed edit
 * writes a single atomic. The hook never mutates the graph itself — the gesture's
 * commit applies the patches.
 *
 * A transform patch's `x`/`y` are **WORLD-space** (the contract the presence
 * render path and `writeOverridesToGraph`'s world→local commit both assume). The
 * The panel edits LOCAL coordinates, so each patch converts local→world by
 * ADDING the parent's world offset (`getParentWorldOffset` — the SAME primitive
 * `writeOverridesToGraph` subtracts on commit, so the round-trip lands the exact
 * local value the panel intended, at any nesting depth). For a line/arrow, X/Y
 * are the minimum endpoint coordinates; changing either translates the stored
 * canonical transform without changing its length or rotation.
 *
 * W / H / ROTATION WRITE PER ELEMENT, AND SO DOES A MULTI-SELECTION. Typing a
 * number sets it on each selected element independently: three elements at 10°,
 * 45° and 80° all become 30° when 30 is typed, each spinning about its own
 * centre and none of them moving. MEASURED — probes N1 (width, with numbers) and
 * R4 (rotation, in prose); `__tests__/.../__goldens__/panelTransformFields.ts`
 * carries the readings.
 *
 * SO THE PANEL IS NOT A SECOND SPELLING OF THE CANVAS GESTURE, and it does not
 * route through the selection-scope pipeline that `@repo/renderer` drives. A
 * rotate DRAG snaps the orientation of the scope whose handle is held and gives
 * every other scope the same delta; a rotate FIELD writes one absolute value to
 * everything. Two verbs, deliberately — R3c measured the drag landing on 30 and
 * 29 where an absolute rule would have given 30 and 30. A field that reached for
 * a pivot would be answering the drag's question.
 *
 * It is also the only reading under which what the field SHOWS and what it
 * WRITES share a unit. These fields have always READ per element (`MIXED` when
 * the selection disagrees), while W and H used to write the selection BOX's
 * size — so a user looking at `100` and typing `200` halved both elements.
 *
 * - X/Y still translate the selection by `Δ = target - bbox.{x,y}` (linear nodes
 *   from endpoint bounds). N1 measured these per element too; migrating them is
 *   a separate change with its own visible consequence — typing one X stacks the
 *   selection on that coordinate — and is NOT done here.
 * - Flip (`toggleFlipHorizontal` / `toggleFlipVertical`) applies per node
 *   uniformly — there's no "flip the selection as a group" mode yet.
 */
export function useTransform(ids: readonly string[]) {
  const { write } = useLiveEditSession();
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const isLineOrArrow = nodes.length > 0 && nodes.every((n) => n.type === 'line' || n.type === 'arrow');
  const exists = nodes.length > 0;

  /**
   * Build a per-id FULL-transform WORLD patch from a LOCAL partial: spread the
   * node's current transform, apply the change, convert x/y local→world. Returns
   * `null` when the node is gone.
   *
   * The partial is typed against the transform COMPONENT, not `TransformSnapshot`
   * — that type carries only x/y/width/height/rotation, while `flipTransform`
   * also produces `flipHorizontal` and `skew`, and those have to be part of the
   * checked contract rather than surviving on the spread alone.
   */
  const transformTarget = (
    graph: SceneGraphLike,
    id: string,
    localPartial: Partial<TransformComponent>,
  ): NodeLiveEditIntent | null => {
    const node = graph.getNode(id);
    const cur = node?.components.transform;
    if (!cur) return null;
    const merged = { ...cur, ...localPartial };
    const off = getParentWorldOffset(graph, node!.parentId);
    return {
      kind: 'node',
      id,
      patch: { transform: { ...merged, x: merged.x + off.x, y: merged.y + off.y } },
    };
  };

  /** Read the graph, build per-id targets, dispatch to the gesture (no-op if empty). */
  const emit = (
    label: string,
    build: (graph: SceneGraphLike) => (NodeLiveEditIntent | null)[],
  ) => {
    if (ids.length === 0) return;
    const graph = requireGraph();
    const targets = build(graph).filter((t): t is NodeLiveEditIntent => t !== null);
    if (targets.length === 0) return;
    write(label, targets);
  };

  const setX = (v: number) => {
    if (ids.length === 1) {
      emit(EDIT_LABEL.x, (g) => {
        const node = g.getNode(ids[0]);
        if (!node) return [];
        const panelPosition = getNodePanelPosition(node);
        return [
          transformTarget(
            g,
            ids[0],
            {
              x: node.components.transform.x + v - panelPosition.x,
            },
          ),
        ];
      });
      return;
    }
    emit(EDIT_LABEL.x, (g) => {
      const bounds = computeCombinedPositionBounds(g, new Set(ids));
      const dx = v - bounds.x;
      return ids.map((id) => {
        const node = g.getNode(id);
        if (!node) return null;
        const t = node.components.transform;
        const localDelta = worldDeltaToParentLocal(g, node, { x: dx, y: 0 });
        return transformTarget(g, id, {
          x: t.x + localDelta.x,
          y: t.y + localDelta.y,
        });
      });
    });
  };

  const setY = (v: number) => {
    if (ids.length === 1) {
      emit(EDIT_LABEL.y, (g) => {
        const node = g.getNode(ids[0]);
        if (!node) return [];
        const panelPosition = getNodePanelPosition(node);
        return [
          transformTarget(
            g,
            ids[0],
            {
              y: node.components.transform.y + v - panelPosition.y,
            },
          ),
        ];
      });
      return;
    }
    emit(EDIT_LABEL.y, (g) => {
      const bounds = computeCombinedPositionBounds(g, new Set(ids));
      const dy = v - bounds.y;
      return ids.map((id) => {
        const node = g.getNode(id);
        if (!node) return null;
        const t = node.components.transform;
        const localDelta = worldDeltaToParentLocal(g, node, { x: 0, y: dy });
        return transformTarget(g, id, {
          x: t.x + localDelta.x,
          y: t.y + localDelta.y,
        });
      });
    });
  };

  /** Write one field's typed value onto every selected element, unchanged. */
  const setOnEach = (label: string, field: keyof TransformComponent, v: number) =>
    emit(label, (g) => ids.map((id) => transformTarget(g, id, { [field]: v })));

  const setWidth = (v: number) => setOnEach(EDIT_LABEL.width, 'width', v);
  const setHeight = (v: number) => setOnEach(EDIT_LABEL.height, 'height', v);
  const setRotation = (v: number) => setOnEach(EDIT_LABEL.rotation, 'rotation', v);

  // Flip applies per-node uniformly — toggleFlipHorizontal on a multi-selection
  // flips each node in place using its own transform rather than mirroring
  // across the bbox center. Group-flip semantics are not in scope here.
  const writeFlip = (label: string, axis: FlipAxis) =>
    emit(label, (g) =>
      ids.map((id) => {
        const t = g.getNode(id)?.components.transform;
        if (!t) return null;
        return transformTarget(
          g,
          id,
          flipTransform(
            { flipHorizontal: t.flipHorizontal ?? false, rotation: t.rotation, skew: t.skew },
            axis,
          ),
        );
      }),
    );

  return {
    x: read((n) => getNodePanelPosition(n).x),
    y: read((n) => getNodePanelPosition(n).y),
    width: read((n) => n.components.transform.width),
    height: read((n) => n.components.transform.height),
    rotation: read((n) => n.components.transform.rotation),
    flipHorizontal: read((n) => n.components.transform.flipHorizontal ?? false),
    isLineOrArrow,
    exists,
    setX,
    setY,
    setWidth,
    setHeight,
    setRotation,
    toggleFlipHorizontal: () => writeFlip(EDIT_LABEL.flipHorizontal, 'horizontal'),
    toggleFlipVertical: () => writeFlip(EDIT_LABEL.flipVertical, 'vertical'),
  };
}
