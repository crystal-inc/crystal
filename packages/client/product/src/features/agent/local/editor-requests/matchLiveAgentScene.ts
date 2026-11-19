import {
  documentEquals,
  fromWorkspaceRenderScope,
  restrictToRenderScope,
  type CrystalDocument,
} from '@repo/crystal-format';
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
  const matches = () => {
    const revision = canvas.document.getRevision();
    if (revision === matchedRevision) return true;
    const current = measureDevWork('agent.scene.read-canvas-scope', () =>
      fromWorkspaceRenderScope(canvas.document, scope),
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
  return { matches, pages: requestedScope.pages, scope: requestedScope };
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
    !sourceMatcher.matches()
  )
    return;
  return { graph, roots, sourceMatcher };
}
