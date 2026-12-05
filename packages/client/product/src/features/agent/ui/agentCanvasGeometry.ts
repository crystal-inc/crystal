import {
  resolveSceneTarget,
  type ResolveSceneTargetInput,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import { createCacheScope } from '@repo/shared';
import { projectedSceneGraph } from '@repo/renderer/rendering/helpers/projectedSceneGraph';
import type { CanvasActivityQuad } from '../application/agentCanvasActivity';
import { effectiveSceneGraph } from '@repo/renderer/rendering/helpers/effectiveSceneGraph';
import { resolvedTargetWorldCorners } from '@repo/renderer/selection/resolvedSelectionGeometry';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';

export type CanvasQuad = CanvasActivityQuad;
export type ReadAgentCanvasGeometry = (id: string) => CanvasQuad | null;

/** Reads the same effective affine boxes as selection chrome; no scene writes. */
export function readAgentCanvasGeometry(
  session: CanvasSession,
  id: string,
  observe?: (graph: SceneGraphLike, id: string) => void,
): CanvasQuad | null {
  const graph = session.binding.state.scene.getState().graph;
  if (!graph || session.signal.aborted) return null;
  const local = session.getLocalScene();
  const effective = local ? effectiveSceneGraph(graph, local) : graph;
  observe?.(effective, id);
  return visibleTargetCorners({
    pageId: session.binding.getPage().id,
    graph: effective,
    components: session.state.getComponentIndex(),
    target: { kind: 'node', nodeId: id },
  });
}

/** A node target is visible only when it and every ancestor are visible. */
function visibleTargetCorners(
  input: ResolveSceneTargetInput & {
    readonly target: Extract<SceneTarget, { kind: 'node' }>;
  },
): CanvasQuad | null {
  const resolved = resolveSceneTarget(input);
  if (
    !resolved?.node.components.appearance.visible ||
    input.graph
      .getAncestors(input.target.nodeId)
      .some((node) => !node.components.appearance.visible)
  )
    return null;
  const corners = resolvedTargetWorldCorners(resolved);
  return corners.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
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
): ReadAgentCanvasGeometry {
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
  return (id) =>
    visibleTargetCorners({
      pageId,
      graph: frozen,
      components,
      target: { kind: 'node', nodeId: id },
    });
}

/** The mounted view's current world reads depend on each physical target and its
 * effective parent chain. The page bounds the observed node IDs. A missing node or
 * an instance keeps broad invalidation until its inputs can be identified again. */
export function createAgentCanvasGeometrySource(session: CanvasSession) {
  const lifetime = createCacheScope();
  const dependencies = lifetime.set<string>();
  let needsAllChanges = false;
  const observe = (graph: SceneGraphLike, target: string) => {
    if (lifetime.disposed) return;
    let id: string | null = target;
    while (id !== null && !needsAllChanges && !dependencies.has(id)) {
      dependencies.add(id);
      const node = graph.getNode(id);
      needsAllChanges = !node || node.components.instance !== undefined;
      id = node?.parentId ?? null;
    }
  };
  return {
    read: (id: string) => readAgentCanvasGeometry(session, id, observe),
    subscribe(listener: () => void) {
      const off = session.subscribeEffectiveScene((dirty, origin, batch) => {
        // A committed transform affects world geometry only for that node and its descendants.
        // Keep structural, appearance and unknown canonical batches broad.
        if ((origin === 'local' || batch?.transformOnly) && dirty && !needsAllChanges) {
          let relevant = false;
          for (const id of dirty) {
            if (dependencies.has(id)) {
              relevant = true;
              break;
            }
          }
          if (!relevant) return;
        }
        dependencies.clear();
        needsAllChanges = false;
        listener();
      });
      return () => {
        off();
        lifetime.dispose();
      };
    },
  };
}
