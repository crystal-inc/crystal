import {
  resolveSceneTarget,
  type ComponentIndexReader,
  type LocalScene,
  type ResolveSceneTargetInput,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { createCacheScope } from '@repo/shared';
import { projectedSceneGraph } from '@repo/renderer/rendering/helpers/projectedSceneGraph';
import type { CanvasActivityQuad } from '../application/agentCanvasActivity';
import { effectiveSceneGraph } from '@repo/renderer/rendering/helpers/effectiveSceneGraph';
import { resolvedTargetWorldCorners } from '@repo/renderer/selection/resolvedSelectionGeometry';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { attachedCanvasScene } from '@/features/editor/core/workspace/attachedCanvasScene';
import type { WorkspacePage } from '@repo/workspace';
import type { EffectiveSceneChangeListener } from '@/features/editor/core/engine/currentLocalScene';

export type CanvasQuad = CanvasActivityQuad;
export type ReadAgentCanvasGeometry = (id: string) => CanvasQuad | null;
export type AgentCanvasGeometryChange =
  Parameters<EffectiveSceneChangeListener>[1];
/** Begin a fresh dependency collection immediately before reading current geometry. */
export type AgentCanvasGeometryListener = (
  origin: AgentCanvasGeometryChange,
  beginRead: () => void,
) => void;

/** Reads the same effective affine boxes as selection chrome; no scene writes. */
export function readAgentCanvasGeometry(
  session: CanvasSession,
  id: string,
): CanvasQuad | null {
  const attached = attachedCanvasScene(session);
  if (!attached || session.signal.aborted) return null;
  const local = session.getLocalScene();
  return readLiveTargetCorners(
    session,
    local ? effectiveSceneGraph(attached.graph, local) : attached.graph,
    id,
  );
}

function readLiveTargetCorners(
  session: CanvasSession,
  graph: SceneGraphLike,
  id: string,
): CanvasQuad | null {
  const page = attachedCanvasScene(session)?.page;
  if (!page) return null;
  return visibleTargetCorners({
    pageId: page.id,
    graph,
    components: session.state.getComponentIndex(),
    target: { kind: 'node', nodeId: id },
  });
}

function visibleTargetCorners(
  input: ResolveSceneTargetInput,
): CanvasQuad | null {
  const resolved = resolveSceneTarget(input);
  if (!resolved?.node.components.appearance.visible) return null;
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
  const attached = attachedCanvasScene(session);
  if (!attached || session.signal.aborted) return () => null;
  const local = session.getLocalScene();
  const effective = local
    ? effectiveSceneGraph(attached.graph, local)
    : attached.graph;
  const nodes = effective.getAllNodes();
  const frozen = projectedSceneGraph(effective, (id) => nodes.get(id), {
    getAllNodes: () => nodes,
  });
  const pageId = attached.page.id;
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
  // One live adapter for this mounted view. Its reads follow both sources;
  // only a graph or renderer rebind invalidates its identity.
  const projection = lifetime.slot<{
    graph: SceneGraphLike;
    local: LocalScene;
    effective: SceneGraphLike;
  } | null>(null);
  // Each target's corners while the shown page, its graph, this view's LocalScene and
  // the component index stand still: one tool call publishes its activity many times
  // over one scene, and unhinted work places every board of the page on each publish.
  // One entry per target asked about since any of them last moved; neither read nor
  // filled while a write is open.
  const corners = lifetime.map<string, CanvasQuad | null>();
  const cornersAt = lifetime.slot<{
    page: WorkspacePage | undefined;
    graph: SceneGraphLike;
    graphVersion: number;
    local: LocalScene | null;
    localRevision: number | undefined;
    components: ComponentIndexReader;
    componentRevision: number;
  } | null>(null);
  let needsAllChanges = false;
  let invalidationPending = false;
  const beginRead = () => {
    corners.clear();
    dependencies.clear();
    needsAllChanges = false;
    invalidationPending = false;
  };
  /** Corners still true of the scene as it stands, or `null` when nothing can say
   * that it stands still: a write is open, a source counts no changes, or the
   * LocalScene has yet to follow the canvas to this graph. */
  const standingCorners = (graph: SceneGraphLike, local: LocalScene | null) => {
    const components = session.state.getComponentIndex();
    const componentRevision = components.getRevision?.();
    if (
      componentRevision === undefined ||
      graph.readsMatchVersion?.() !== true ||
      (local && !(local.isBasedOn(graph) && local.readsMatchRevision()))
    )
      return null;
    const page = attachedCanvasScene(session)?.page;
    const graphVersion = graph.getVersion();
    const localRevision = local?.getRevision();
    const at = cornersAt.current;
    if (
      at?.page !== page ||
      at?.graph !== graph ||
      at.graphVersion !== graphVersion ||
      at.local !== local ||
      at.localRevision !== localRevision ||
      at.components !== components ||
      at.componentRevision !== componentRevision
    ) {
      corners.clear();
      cornersAt.current = {
        page,
        graph,
        graphVersion,
        local,
        localRevision,
        components,
        componentRevision,
      };
    }
    return corners;
  };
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
  const subscribeInvalidation = (listener: AgentCanvasGeometryListener) => {
    const off = session.subscribeEffectiveScene((dirty, origin, batch) => {
      if (origin === 'rebind') projection.current = null;
      // A committed transform affects world geometry only for that node and its descendants.
      // A pending refresh may have changed the parent chains needed by local reads.
      if (
        !invalidationPending &&
        !needsAllChanges &&
        dirty &&
        (origin === 'local' || batch?.transformOnly)
      ) {
        let relevant = false;
        for (const id of dirty) {
          if (dependencies.has(id)) {
            relevant = true;
            break;
          }
        }
        if (!relevant) return;
      }
      invalidationPending = true;
      listener(origin, beginRead);
    });
    return () => {
      off();
      lifetime.dispose();
    };
  };
  return {
    read(id: string) {
      if (lifetime.disposed) return readAgentCanvasGeometry(session, id);
      const graph = session.binding.state.scene.getState().graph;
      if (!graph || session.signal.aborted) return null;
      const local = session.getLocalScene();
      const standing = standingCorners(graph, local);
      const known = standing?.get(id);
      if (known !== undefined) return known;
      let effective: SceneGraphLike = graph;
      if (local) {
        const previous = projection.current;
        if (previous?.graph === graph && previous.local === local) {
          effective = previous.effective;
        } else {
          effective = effectiveSceneGraph(graph, local);
          projection.current = { graph, local, effective };
        }
      }
      observe(effective, id);
      const quad = readLiveTargetCorners(session, effective, id);
      standing?.set(id, quad);
      return quad;
    },
    subscribe(refresh: () => void) {
      return subscribeInvalidation((_origin, beginRead) => {
        beginRead();
        refresh();
      });
    },
    subscribeInvalidation,
  };
}
