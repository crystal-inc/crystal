import { resolveSceneTarget } from '@repo/engine/scene';
import { projectedSceneGraph } from '@repo/renderer/rendering/helpers/projectedSceneGraph';
import type { CanvasActivityQuad } from '../application/agentCanvasActivity';
import { effectiveSceneGraph } from '@repo/renderer/rendering/helpers/effectiveSceneGraph';
import { resolvedTargetWorldCorners } from '@repo/renderer/selection/resolvedSelectionGeometry';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';

export type CanvasQuad = CanvasActivityQuad;

/** Reads the same effective affine boxes as selection chrome; no scene writes. */
export function readAgentCanvasGeometry(
  session: CanvasSession,
  id: string,
): CanvasQuad | null {
  const graph = session.binding.state.scene.getState().graph;
  if (!graph || session.signal.aborted) return null;
  const local = session.getLocalScene();
  const effective = local ? effectiveSceneGraph(graph, local) : graph;
  const resolved = resolveSceneTarget({
    pageId: session.binding.getPage().id,
    graph: effective,
    components: session.state.getComponentIndex(),
    target: { kind: 'node', nodeId: id },
  });
  if (
    !resolved?.node.components.appearance.visible ||
    effective
      .getAncestors(id)
      .some((node) => !node.components.appearance.visible)
  )
    return null;
  const corners = resolvedTargetWorldCorners(resolved);
  return corners.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    ? corners
    : null;
}

/** Loading belongs to the outermost frame, independently of the effect's target. */
export function readAgentCanvasFrameIds(
  session: CanvasSession,
  ids: readonly string[],
): readonly string[] {
  const graph = session.binding.state.scene.getState().graph;
  if (!graph) return [];
  return [
    ...new Set(
      ids.flatMap((id) => {
        const node = graph.getNode(id);
        if (!node) return [];
        const frames = [node, ...graph.getAncestors(id)].filter(
          (item) => item.type === 'frame' && !item.components.componentSet,
        );
        const top = frames.at(-1);
        return top ? [top.id] : [];
      }),
    ),
  ];
}

export function readAgentCanvasRootIds(
  session: CanvasSession,
): readonly string[] {
  const graph = session.binding.state.scene.getState().graph;
  return (
    graph?.getRootIds().filter((id) => graph.getNode(id)?.type === 'frame') ??
    []
  );
}

export function interpolateCanvasQuad(
  from: CanvasQuad,
  to: CanvasQuad,
  t: number,
): CanvasQuad {
  const point = (i: 0 | 1 | 2 | 3) => ({
    x: from[i].x + (to[i].x - from[i].x) * t,
    y: from[i].y + (to[i].y - from[i].y) * t,
  });
  return [point(0), point(1), point(2), point(3)];
}

export function collapseCanvasQuad(quad: CanvasQuad): CanvasQuad {
  const center = {
    x: quad.reduce((s, p) => s + p.x, 0) / 4,
    y: quad.reduce((s, p) => s + p.y, 0) / 4,
  };
  return [center, center, center, center];
}

/** Freeze immutable node references; calculate only the addressed old boxes after apply.
 * Eight retained row readers are bounded by the acquired page's node count, not by
 * an arbitrary prefix that could miss a delete arriving before its tool stream.
 */
export function captureAgentCanvasGeometry(
  session: CanvasSession,
): (id: string) => CanvasQuad | null {
  const graph = session.binding.state.scene.getState().graph;
  if (!graph || session.signal.aborted) return () => null;
  const local = session.getLocalScene();
  const effective = local ? effectiveSceneGraph(graph, local) : graph;
  const nodes = effective.getAllNodes();
  const frozen = projectedSceneGraph(effective, (id) => nodes.get(id), {
    getAllNodes: () => nodes,
  });
  const pageId = session.binding.getPage().id;
  const components = session.document.componentRegistry.captureReader();
  return (id) => {
    const resolved = resolveSceneTarget({
      pageId,
      graph: frozen,
      components,
      target: { kind: 'node', nodeId: id },
    });
    if (
      !resolved?.node.components.appearance.visible ||
      frozen
        .getAncestors(id)
        .some((node) => !node.components.appearance.visible)
    )
      return null;
    const corners = resolvedTargetWorldCorners(resolved);
    return corners.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
      ? corners
      : null;
  };
}
