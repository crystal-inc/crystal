import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { hasComponent } from '@repo/engine/nodes';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { SceneGraph } from '@repo/engine/scene';
import type { LayoutConfig, LayoutMode, CrossAxisAlign } from '@repo/engine/layout';
import { wrapInFrame } from '@/features/editor/core/operations/wrapInFrame';

const DEFAULT_LAYOUT: LayoutConfig = {
  mode: 'vertical',
  primaryAxisAlign: 'min',
  crossAxisAlign: 'min',
  paddingTop: 0,
  paddingRight: 0,
  paddingBottom: 0,
  paddingLeft: 0,
  gap: 0,
  itemReverseZIndex: false,
  widthSizing: 'hug',
  heightSizing: 'hug',
};

/**
 * Figma-style Shift+A behavior:
 * - empty selection                → no-op
 * - single frame (has children)    → toggle auto-layout on/off in place
 * - single primitive               → wrap in new auto-layout frame
 * - multi-selection                → wrap in new auto-layout frame, direction
 *                                    and gap inferred from spatial arrangement
 */
export function toggleAutoLayoutOnSelection(): void {
  const scene = useSceneStore.getState();
  const selection = useSelectionStore.getState();
  const graph = scene.graph;

  const selectedIds = [...selection.selectedIds];
  if (selectedIds.length === 0) return;

  const topLevel = selectedIds.filter((id) => {
    const node = graph.getNode(id);
    if (!node || !node.parentId) return true;
    return !selection.selectedIds.has(node.parentId);
  });
  if (topLevel.length === 0) return;

  if (topLevel.length === 1) {
    const onlyId = topLevel[0]!;
    const node = graph.getNode(onlyId);
    if (!node) return;

    if (hasComponent(node, 'children')) {
      toggleOnFrame(onlyId, node.components.children);
      return;
    }

    const wrapperId = wrapInFrame([onlyId]);
    if (!wrapperId) return;
    scene.updateComponent(wrapperId, 'children', { layout: { ...DEFAULT_LAYOUT } });
    selection.setSelection([wrapperId]);
    return;
  }

  const inferred = inferAutoLayoutConfig(graph, topLevel);
  const sortedIds = sortByPrimaryAxis(graph, topLevel, inferred.mode);
  const wrapperId = wrapInFrame(sortedIds);
  if (!wrapperId) return;
  scene.updateComponent(wrapperId, 'children', { layout: inferred });
  selection.setSelection([wrapperId]);
}

function toggleOnFrame(
  nodeId: string,
  children: NonNullable<ReturnType<SceneGraph['getNode']>>['components']['children'],
): void {
  const scene = useSceneStore.getState();
  const graph = scene.graph;

  if (children && 'layout' in children && children.layout) {
    scene.updateComponent(nodeId, 'children', { layout: null });
    for (const childId of children.childrenIds) {
      const child = graph.getNode(childId);
      if (child?.components.layoutChild) {
        scene.removeComponent(childId, 'layoutChild');
      }
    }
    return;
  }

  scene.updateComponent(nodeId, 'children', { layout: { ...DEFAULT_LAYOUT } });
}

function inferAutoLayoutConfig(graph: SceneGraph, ids: string[]): LayoutConfig {
  const bounds = ids.map((id) => getNodeWorldBounds(graph, id));

  const spreadX =
    Math.max(...bounds.map((b) => b.x + b.width)) -
    Math.min(...bounds.map((b) => b.x));
  const spreadY =
    Math.max(...bounds.map((b) => b.y + b.height)) -
    Math.min(...bounds.map((b) => b.y));

  const mode: LayoutMode = spreadX >= spreadY ? 'horizontal' : 'vertical';

  const sorted = [...bounds].sort((a, b) =>
    mode === 'horizontal' ? a.x - b.x : a.y - b.y,
  );
  let totalGap = 0;
  let gapCount = 0;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const curr = sorted[i]!;
    const gap =
      mode === 'horizontal'
        ? curr.x - (prev.x + prev.width)
        : curr.y - (prev.y + prev.height);
    if (gap >= 0) {
      totalGap += gap;
      gapCount++;
    }
  }
  const gap = gapCount > 0 ? Math.round(totalGap / gapCount) : 0;

  const crossAxisAlign = inferCrossAlign(bounds, mode);

  return {
    mode,
    primaryAxisAlign: 'min',
    crossAxisAlign,
    paddingTop: 0,
    paddingRight: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    gap: Math.max(0, gap),
    itemReverseZIndex: false,
    widthSizing: 'hug',
    heightSizing: 'hug',
  };
}

function inferCrossAlign(
  bounds: ReturnType<typeof getNodeWorldBounds>[],
  mode: LayoutMode,
): CrossAxisAlign {
  const tolerance = 1;
  const crossStart = (b: { x: number; y: number }) =>
    mode === 'horizontal' ? b.y : b.x;
  const crossEnd = (b: { x: number; y: number; width: number; height: number }) =>
    mode === 'horizontal' ? b.y + b.height : b.x + b.width;

  const minEdge = Math.min(...bounds.map(crossStart));
  const maxEdge = Math.max(...bounds.map(crossEnd));
  const centerLine = (minEdge + maxEdge) / 2;

  const allAtMin = bounds.every((b) => Math.abs(crossStart(b) - minEdge) < tolerance);
  if (allAtMin) return 'min';

  const allAtMax = bounds.every((b) => Math.abs(crossEnd(b) - maxEdge) < tolerance);
  if (allAtMax) return 'max';

  const allCentered = bounds.every((b) => {
    const c = (crossStart(b) + crossEnd(b)) / 2;
    return Math.abs(c - centerLine) < tolerance;
  });
  if (allCentered) return 'center';

  return 'min';
}

function sortByPrimaryAxis(
  graph: SceneGraph,
  ids: string[],
  mode: LayoutMode,
): string[] {
  return [...ids].sort((aId, bId) => {
    const a = getNodeWorldBounds(graph, aId);
    const b = getNodeWorldBounds(graph, bId);
    return mode === 'horizontal' ? a.x - b.x : a.y - b.y;
  });
}
