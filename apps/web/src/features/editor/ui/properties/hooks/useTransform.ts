import {
  flipTransform,
  computeCombinedBounds,
  computeResize,
  computeRotate,
  type FlipAxis,
  type TransformSnapshot,
} from '@repo/engine/geometry';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import {
  useSceneStore,
  useSceneNodes,
  requireGraph,
} from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';

/**
 * Reactive transform bindings for a selection.
 *
 * Single-selection writes are direct `updateComponent` calls — same as main's
 * convention. Multi-selection writes use bbox-delta math from
 * `@repo/engine/geometry` so the UI matches what the canvas's drag/resize
 * gestures produce:
 *
 * - X/Y → translate the entire selection by `Δ = target - bbox.{x,y}`.
 * - W/H → `computeResize` from the east / south handle by the cursor delta.
 * - Rotation → `computeRotate` around the bbox center by the rotation delta.
 *
 * The bbox-delta paths read the graph snapshot once and apply per-id deltas
 * inside a single synchronous `graph.batchUpdate` — the SAME undo-tracked,
 * coalescing primitive `useEditSelection` uses. They don't go THROUGH
 * `useEditSelection` because that helper is for "same patch fan-out" cases,
 * not for one-shot graph-aware computations; but both route the live multi-
 * write through `batchUpdate` so a scrub-drag on a multi-selection stays
 * responsive on every id and collapses to one undo step (no async
 * `doc.atomic`, no per-frame step boundary).
 *
 * Flip (`toggleFlipHorizontal` / `toggleFlipVertical`) applies per-node
 * uniformly — there's no "flip the selection as a group" mode yet.
 */
export function useTransform(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const isLineOrArrow = nodes.length > 0 && nodes.every((n) => n.type === 'line' || n.type === 'arrow');
  const exists = nodes.length > 0;

  // Snapshot helpers — used for the bbox-delta writes below.
  const snapshotIds = (): Map<string, TransformSnapshot> => {
    const graph = requireGraph();
    const out = new Map<string, TransformSnapshot>();
    for (const id of ids) {
      const t = graph.getNode(id)?.components.transform;
      if (!t) continue;
      out.set(id, { x: t.x, y: t.y, width: t.width, height: t.height, rotation: t.rotation });
    }
    return out;
  };

  const writeMulti = (apply: (graph: ReturnType<typeof requireGraph>) => void) => {
    if (ids.length === 0) return;
    const graph = requireGraph();
    graph.batchUpdate(() => apply(graph));
  };

  const setX = (v: number) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateComponent(ids[0], 'transform', { x: v });
      return;
    }
    writeMulti((graph) => {
      const bounds = computeCombinedBounds(graph, new Set(ids));
      const dx = v - bounds.x;
      for (const id of ids) {
        const t = graph.getNode(id)?.components.transform;
        if (!t) continue;
        graph.updateComponent(id, 'transform', { x: t.x + dx });
      }
    });
  };

  const setY = (v: number) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateComponent(ids[0], 'transform', { y: v });
      return;
    }
    writeMulti((graph) => {
      const bounds = computeCombinedBounds(graph, new Set(ids));
      const dy = v - bounds.y;
      for (const id of ids) {
        const t = graph.getNode(id)?.components.transform;
        if (!t) continue;
        graph.updateComponent(id, 'transform', { y: t.y + dy });
      }
    });
  };

  const setWidth = (v: number) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateComponent(ids[0], 'transform', { width: v });
      return;
    }
    writeMulti((graph) => {
      const snaps = snapshotIds();
      const bounds = computeCombinedBounds(graph, new Set(ids));
      // East handle: cursor moves by (v - bounds.width) horizontally.
      const deltas = computeResize(snaps, bounds, 'e', { x: v - bounds.width, y: 0 }, { shift: false, alt: false });
      for (const [id, partial] of deltas) {
        graph.updateComponent(id, 'transform', partial);
      }
    });
  };

  const setHeight = (v: number) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateComponent(ids[0], 'transform', { height: v });
      return;
    }
    writeMulti((graph) => {
      const snaps = snapshotIds();
      const bounds = computeCombinedBounds(graph, new Set(ids));
      const deltas = computeResize(snaps, bounds, 's', { x: 0, y: v - bounds.height }, { shift: false, alt: false });
      for (const [id, partial] of deltas) {
        graph.updateComponent(id, 'transform', partial);
      }
    });
  };

  const setRotation = (v: number) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      updateComponent(ids[0], 'transform', { rotation: v });
      return;
    }
    writeMulti((graph) => {
      const snaps = snapshotIds();
      const bounds = computeCombinedBounds(graph, new Set(ids));
      // Pick a representative current rotation — when MIXED we still need a
      // starting angle so the delta math is well-defined. Use the first node.
      const firstRotation = snaps.values().next().value?.rotation ?? 0;
      const deltaDeg = v - firstRotation;
      const deltaRad = (deltaDeg * Math.PI) / 180;
      const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      const cursor = { x: center.x + Math.cos(deltaRad), y: center.y + Math.sin(deltaRad) };
      const deltas = computeRotate(snaps, center, 0, cursor, false);
      for (const [id, partial] of deltas) {
        graph.updateComponent(id, 'transform', partial);
      }
    });
  };

  // Flip applies per-node uniformly — toggleFlipHorizontal on a multi-selection
  // flips each node in place using its own transform rather than mirroring
  // across the bbox center. Group-flip semantics are not in scope here.
  const writeFlip = (label: string, axis: FlipAxis) =>
    edit(label, (id) => {
      const t = useSceneStore.getState().graph?.getNode(id)?.components.transform;
      if (!t) return;
      updateComponent(
        id,
        'transform',
        flipTransform({ flipHorizontal: t.flipHorizontal ?? false, rotation: t.rotation }, axis),
      );
    });

  return {
    x: read((n) => n.components.transform.x),
    y: read((n) => n.components.transform.y),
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
