import {
  flipTransform,
  computeCombinedBounds,
  computeCombinedPositionBounds,
  computeResize,
  computeRotate,
  getParentWorldOffset,
  invertAffine,
  mapAffineVector,
  nodeWorldAffine,
  type FlipAxis,
  type Point,
  type TransformSnapshot,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { NodeLiveEditIntent } from '@repo/renderer';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import {
  useSceneNodes,
  requireGraph,
} from '@/features/editor/core/stores/scene';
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
 * - Single-id X/Y/W/H/rotation → the typed value straight onto that node,
 *   except linear X/Y which translate from endpoint bounds.
 * - Multi-id uses bbox-delta math from `@repo/engine/geometry` so the UI matches
 *   the canvas's drag/resize gestures: X/Y translate by `Δ = target - bbox.{x,y}`,
 *   W/H `computeResize` from the east / south handle, rotation `computeRotate`
 *   around the bbox center. Each result is re-expressed as a per-id full-transform
 *   world patch — identical committed values to a direct `updateComponent`.
 *
 * Flip (`toggleFlipHorizontal` / `toggleFlipVertical`) applies per-node
 * uniformly — there's no "flip the selection as a group" mode yet.
 */
export function useTransform(ids: readonly string[]) {
  const { write } = useLiveEditSession();
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const isLineOrArrow =
    nodes.length > 0 &&
    nodes.every((n) => n.type === 'line' || n.type === 'arrow');
  const exists = nodes.length > 0;
  const rotation = read((n) => n.components.transform.rotation);

  /**
   * Build a per-id FULL-transform WORLD patch from a LOCAL partial: spread the
   * node's current transform, apply the change, convert x/y local→world. Returns
   * `null` when the node is gone.
   */
  const transformTarget = (
    graph: SceneGraphLike,
    id: string,
    localPartial: Partial<TransformSnapshot>,
  ): NodeLiveEditIntent | null => {
    const node = graph.getNode(id);
    const cur = node?.components.transform;
    if (!cur) return null;
    const merged = { ...cur, ...localPartial };
    const off = getParentWorldOffset(graph, node!.parentId);
    return {
      kind: 'node',
      id,
      patch: {
        transform: { ...merged, x: merged.x + off.x, y: merged.y + off.y },
      },
    };
  };

  /** Read the graph, build per-id targets, dispatch to the gesture (no-op if empty). */
  const emit = (
    label: string,
    build: (graph: SceneGraphLike) => (NodeLiveEditIntent | null)[],
  ) => {
    if (ids.length === 0) return;
    const graph = requireGraph();
    const targets = build(graph).filter(
      (t): t is NodeLiveEditIntent => t !== null,
    );
    if (targets.length === 0) return;
    write(label, targets);
  };

  const snapshotIds = (
    graph: SceneGraphLike,
  ): Map<string, TransformSnapshot> => {
    const out = new Map<string, TransformSnapshot>();
    for (const id of ids) {
      const t = graph.getNode(id)?.components.transform;
      if (!t) continue;
      out.set(id, {
        x: t.x,
        y: t.y,
        width: t.width,
        height: t.height,
        rotation: t.rotation,
      });
    }
    return out;
  };

  const setX = (v: number) => {
    if (ids.length === 1) {
      emit(EDIT_LABEL.x, (g) => {
        const node = g.getNode(ids[0]);
        if (!node) return [];
        const panelPosition = getNodePanelPosition(node);
        return [
          transformTarget(g, ids[0], {
            x: node.components.transform.x + v - panelPosition.x,
          }),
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
          transformTarget(g, ids[0], {
            y: node.components.transform.y + v - panelPosition.y,
          }),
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

  const setWidth = (v: number) => {
    if (ids.length === 1) {
      emit(EDIT_LABEL.width, (g) => [transformTarget(g, ids[0], { width: v })]);
      return;
    }
    emit(EDIT_LABEL.width, (g) => {
      const snaps = snapshotIds(g);
      const bounds = computeCombinedBounds(g, new Set(ids));
      // East handle: cursor moves by (v - bounds.width) horizontally.
      const deltas = computeResize(
        snaps,
        bounds,
        'e',
        { x: v - bounds.width, y: 0 },
        { shift: false, alt: false },
      );
      return [...deltas].map(([id, partial]) =>
        transformTarget(g, id, partial),
      );
    });
  };

  const setHeight = (v: number) => {
    if (ids.length === 1) {
      emit(EDIT_LABEL.height, (g) => [
        transformTarget(g, ids[0], { height: v }),
      ]);
      return;
    }
    emit(EDIT_LABEL.height, (g) => {
      const snaps = snapshotIds(g);
      const bounds = computeCombinedBounds(g, new Set(ids));
      const deltas = computeResize(
        snaps,
        bounds,
        's',
        { x: 0, y: v - bounds.height },
        { shift: false, alt: false },
      );
      return [...deltas].map(([id, partial]) =>
        transformTarget(g, id, partial),
      );
    });
  };

  const setRotation = (v: number) => {
    if (ids.length === 1) {
      emit(EDIT_LABEL.rotation, (g) => [
        transformTarget(g, ids[0], { rotation: v }),
      ]);
      return;
    }
    emit(EDIT_LABEL.rotation, (g) => {
      const snaps = snapshotIds(g);
      const bounds = computeCombinedBounds(g, new Set(ids));
      // Pick a representative current rotation — when MIXED we still need a
      // starting angle so the delta math is well-defined. Use the first node.
      const firstRotation = snaps.values().next().value?.rotation ?? 0;
      const deltaDeg = v - firstRotation;
      const deltaRad = (deltaDeg * Math.PI) / 180;
      const center = {
        x: bounds.x + bounds.width / 2,
        y: bounds.y + bounds.height / 2,
      };
      const cursor = {
        x: center.x + Math.cos(deltaRad),
        y: center.y + Math.sin(deltaRad),
      };
      const deltas = computeRotate(snaps, center, 0, cursor, false);
      return [...deltas].map(([id, partial]) =>
        transformTarget(g, id, partial),
      );
    });
  };

  const rotate90 = () => {
    const base =
      typeof rotation === 'number'
        ? rotation
        : (nodes[0]?.components.transform.rotation ?? 0);
    setRotation((((base + 90) % 360) + 360) % 360);
  };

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
            { flipHorizontal: t.flipHorizontal ?? false, rotation: t.rotation },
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
    rotation,
    flipHorizontal: read((n) => n.components.transform.flipHorizontal ?? false),
    isLineOrArrow,
    exists,
    setX,
    setY,
    setWidth,
    setHeight,
    setRotation,
    rotate90,
    toggleFlipHorizontal: () =>
      writeFlip(EDIT_LABEL.flipHorizontal, 'horizontal'),
    toggleFlipVertical: () => writeFlip(EDIT_LABEL.flipVertical, 'vertical'),
  };
}
