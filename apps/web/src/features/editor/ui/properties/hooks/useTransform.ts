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
import { useLiveGesture } from '@/features/editor/core/workspace/useLiveGesture';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';

/**
 * Reactive transform bindings for a selection.
 *
 * Every write — single or multi — routes through the live-scrub session
 * (`useLiveGesture`): a scrub-drag previews on every id and collapses to ONE
 * labeled undo entry on release (pause-proof), while a typed edit writes a
 * single atomic. Single-selection is a direct `updateComponent`;
 * multi-selection uses bbox-delta math from `@repo/engine/geometry` so the UI
 * matches the canvas's drag/resize gestures:
 *
 * - X/Y → translate the entire selection by `Δ = target - bbox.{x,y}`.
 * - W/H → `computeResize` from the east / south handle by the cursor delta.
 * - Rotation → `computeRotate` around the bbox center by the rotation delta.
 *
 * The multi paths don't go THROUGH `useEditSelection` (that helper is for
 * "same patch fan-out", not one-shot graph-aware computations) but share the
 * same `run` primitive, so single/multi undo behavior is identical. Each mutate
 * is absolute (reads the live graph, drives to the target) so the session can
 * replay it after a revert on release.
 *
 * Flip (`toggleFlipHorizontal` / `toggleFlipVertical`) applies per-node
 * uniformly — there's no "flip the selection as a group" mode yet.
 */
export function useTransform(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const { run } = useLiveGesture();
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

  const writeMulti = (
    label: string,
    apply: (graph: ReturnType<typeof requireGraph>) => void,
  ) => {
    if (ids.length === 0) return;
    // Absolute mutate: re-reads the graph at call time (live during preview, the
    // reverted start state on release) so replay after a revert lands the full
    // delta from the pre-scrub bounds.
    run(label, () => apply(requireGraph()), ids);
  };

  /** Single-id transform patch — same batch-on-release path as multi. */
  const writeOne = (label: string, patch: Partial<TransformSnapshot>) =>
    run(label, () => updateComponent(ids[0], 'transform', patch), ids);

  const setX = (v: number) => {
    if (ids.length === 0) return;
    if (ids.length === 1) {
      writeOne(EDIT_LABEL.x, { x: v });
      return;
    }
    writeMulti(EDIT_LABEL.x, (graph) => {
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
      writeOne(EDIT_LABEL.y, { y: v });
      return;
    }
    writeMulti(EDIT_LABEL.y, (graph) => {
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
      writeOne(EDIT_LABEL.width, { width: v });
      return;
    }
    writeMulti(EDIT_LABEL.width, (graph) => {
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
      writeOne(EDIT_LABEL.height, { height: v });
      return;
    }
    writeMulti(EDIT_LABEL.height, (graph) => {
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
      writeOne(EDIT_LABEL.rotation, { rotation: v });
      return;
    }
    writeMulti(EDIT_LABEL.rotation, (graph) => {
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
