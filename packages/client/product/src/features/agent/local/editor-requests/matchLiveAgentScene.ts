import {
  canonicalNumber,
  documentEquals,
  fromWorkspaceRenderScope,
  restrictToRenderScope,
  type CrystalDocument,
} from '@repo/crystal-format';
import { normalizeTransformForWrite, type BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { measureDevWork } from '@repo/shared';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';

/** Certify just the requested design. Reuse the comparison until this workspace changes. */
export function agentSceneSourceMatcher(
  canvas: CanvasSession,
  source: CrystalDocument,
  rootIds: readonly string[],
) {
  const scope = { rootIds };
  const requestedScope = measureDevWork('agent.scene.scope-request', () =>
    restrictToRenderScope(source, scope),
  );
  let matchedRevision: string | undefined;
  let roundedAttributes = false;
  const matches = () => {
    const revision = canvas.document.getRevision();
    if (revision === matchedRevision) return true;
    matchedRevision = undefined;
    roundedAttributes = false;
    const current = measureDevWork('agent.scene.read-canvas-scope', () =>
      fromWorkspaceRenderScope(canvas.document, scope, () => {
        roundedAttributes = true;
      }),
    );
    if (
      !measureDevWork('agent.scene.compare-scope', () =>
        documentEquals(current, requestedScope),
      )
    )
      return false;
    matchedRevision = revision;
    return true;
  };
  return {
    matches,
    canBorrow: () => matches() && !roundedAttributes,
    pages: requestedScope.pages,
    scope: requestedScope,
  };
}

export function hasLivePreview(canvas: CanvasSession, pageId: string): boolean {
  return (
    canvas.getLocalScene()?.isEmpty(undefined, { normalOnly: true }) ===
      false ||
    canvas.presence.getLocalPresence() !== null ||
    canvas.presence.getRemotePresences().size > 0 ||
    canvas.presence
      .getRemoteCollaborators?.(pageId)
      .some((peer) => peer.gesture || peer.scenePreview) === true
  );
}

export function areIndependentFrameRoots(
  graph: Pick<SceneGraphLike, 'getNode'>,
  source: CrystalDocument,
  pageId: string,
  roots: Iterable<string>,
): boolean {
  for (const id of roots) {
    const node = graph.getNode(id);
    if (
      source.nodes.get(id)?.pageId !== pageId ||
      node?.type !== 'frame' ||
      node.parentId !== null ||
      node.components.componentSet ||
      node.components.instance
    )
      return false;
  }
  return true;
}

/** Match the requested frames and their layout dependencies against the canonical page. */
export function matchLiveAgentScene(
  canvas: CanvasSession,
  source: CrystalDocument,
  request: { pageId?: string; rootIds: readonly string[] },
  maxNodes: number,
) {
  if (!canvas.binding.isCurrent()) return;
  const page = canvas.binding.getPage();
  if (request.pageId !== undefined && request.pageId !== page.id) return;
  if (!request.rootIds.length) return;
  const selected = new Set(request.rootIds);
  const graph = canvas.binding.getGraph();
  if (!areIndependentFrameRoots(graph, source, page.id, selected)) return;
  const roots = graph.getRootIds().filter((id) => selected.has(id));
  const sourceMatcher = agentSceneSourceMatcher(canvas, source, roots);
  const scoped = sourceMatcher.scope;
  if (
    scoped.nodes.size > maxNodes ||
    scoped.pages.length !== 1 ||
    !sourceMatcher.canBorrow()
  )
    return;
  // An instance can depend on a component outside the selected frame. Every
  // participating node must retain the same transform as a .crystal import.
  const nodes = new Map<string, BaseNode>();
  for (const id of scoped.nodes.keys()) {
    const node = graph.getNode(id);
    if (!node || !preservesRequestedTransform(node)) return;
    nodes.set(id, node);
  }
  return { graph, roots, nodes, sourceMatcher };
}

/** A retained native transform may have more precision than a .crystal import.
 * In that case only the request-owned materializer can supply its stated geometry. */
function preservesRequestedTransform(node: BaseNode): boolean {
  const transform = node.components.transform;
  const imported = normalizeTransformForWrite(node.type, transform);
  return (['x', 'y', 'width', 'height', 'rotation', 'skew'] as const).every(
    (key) =>
      imported[key] === undefined ||
      canonicalNumber(imported[key]!) === transform[key],
  );
}
