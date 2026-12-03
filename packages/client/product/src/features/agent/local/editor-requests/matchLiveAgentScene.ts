import {
  canonicalNumber,
  childrenOf,
  documentEquals,
  fromUnambiguousWorkspaceRenderScope,
  nodesInDocumentOrder,
  preservesPrintedNode,
  type ProjectionPrecision,
  type CrystalDocument,
} from '@repo/crystal-format';
import type { RasterSceneScope } from '@repo/design-render/rasterScene';
import { normalizeTransformForWrite, type BaseNode } from '@repo/engine/nodes';
import type { SceneGraphLike } from '@repo/engine/scene';
import { areValueSourcesMaterialized } from '@repo/workspace';
import { measureDevWork } from '@repo/shared';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { findScenePage } from '@/features/editor/core/engine/scenePage';

/** The page the canvas shows and its graph, or `null` while it shows none. A reader
 * that awaits between reads uses this rather than the binding's throwing getters, so a
 * scene detached meanwhile reads as a changed scene. */
export function attachedCanvasScene(
  canvas: Pick<CanvasSession, 'document' | 'binding'>,
) {
  const graph = canvas.binding.state.scene.getState().graph;
  const page = graph ? findScenePage(canvas.document, graph) : undefined;
  return graph && page ? { graph, page } : null;
}

/** What an open canvas must hold for it to answer an agent request instead of an isolated scene. */
export interface LiveSceneSource {
  /** Whether the canvas document still holds the requested design. */
  matches(): boolean;
  /** The requested scope's canonical nodes, parents first. */
  matchingNodes(): ReadonlyMap<string, BaseNode> | undefined;
  /** The page the request places `id` on. */
  pageOf(id: string): string | undefined;
  /** The scope's page roots on `pageId`: the requested roots and the component sets they render. */
  scopeRoots(pageId: string): readonly string[];
  /** Every page the scope reaches; a capture pins the ones other than its own. */
  readonly pages: readonly { readonly id: string }[];
}

/** Certify just the requested design. Reuse the comparison until this workspace changes. */
export function agentSceneSourceMatcher(
  canvas: Pick<CanvasSession, 'document'>,
  scope: RasterSceneScope,
  precision: ProjectionPrecision = 'exact',
): LiveSceneSource {
  const requestedScope = scope.document;
  let checkedRevision: string | undefined;
  let matchedNodes: ReadonlyMap<string, BaseNode> | undefined;
  const matchingNodes = () => {
    if (canvas.document.hasUnpublishedChanges) return undefined;
    const revision = canvas.document.getRevision();
    if (revision === checkedRevision) return matchedNodes;
    checkedRevision = revision;
    matchedNodes = undefined;
    let roundedAttributes = false;
    const current = measureDevWork('agent.scene.read-canvas-scope', () =>
      fromUnambiguousWorkspaceRenderScope(canvas.document, scope, () => {
        roundedAttributes = true;
      }, precision, requestedScope),
    );
    if (
      !current || roundedAttributes ||
      !measureDevWork('agent.scene.compare-scope', () =>
        documentEquals(current, requestedScope),
      )
    )
      return undefined;
    // Import normalizes retained native transforms and re-resolves authored bindings.
    const nodes = new Map<string, BaseNode>();
    const boundNodes: { pageId: string; node: BaseNode }[] = [];
    // Font registration and subset codepoint order follow a fresh materialization.
    for (const requested of nodesInDocumentOrder(requestedScope)) {
      const node = canvas.document.getPage(requested.pageId)?.sceneGraph.getNode(requested.id);
      if (!node || !preservesRequestedTransform(node)) return undefined;
      nodes.set(node.id, node);
      if (isBound(node)) boundNodes.push({ pageId: requested.pageId, node });
    }
    if (nodes.size !== requestedScope.nodes.size) return undefined;
    if (boundNodes.length && !areValueSourcesMaterialized(canvas.document, boundNodes)) return undefined;
    matchedNodes = nodes;
    return nodes;
  };
  return {
    matches: () => matchingNodes() !== undefined,
    matchingNodes,
    pageOf: (id) => requestedScope.nodes.get(id)?.pageId,
    scopeRoots: (pageId) => childrenOf(requestedScope, `page:${pageId}`),
    pages: requestedScope.pages,
  };
}

/**
 * The request names the replica state it printed (`revision`). A canvas document at that same
 * revision can borrow nodes whose printed precision and page ownership it can certify.
 * A scope reaching another page is isolated.
 */
export function revisionSceneSource(
  canvas: Pick<CanvasSession, 'document' | 'binding'>,
  revision: string,
  rootIds: readonly string[],
  precision: ProjectionPrecision,
  maxNodes: number,
): LiveSceneSource {
  let resolved:
    | { pageId: string; scope: LiveRevisionScope | undefined }
    | undefined;
  const matches = () => !canvas.document.hasUnpublishedChanges && canvas.document.getRevision() === revision;
  const scope = (): LiveRevisionScope | undefined => {
    if (!matches() || !canvas.binding.isCurrent()) return undefined;
    const attached = attachedCanvasScene(canvas);
    if (!attached) return undefined;
    const { page, graph } = attached;
    // One revision is one state; only the bound page can change under it.
    if (resolved?.pageId !== page.id)
      resolved = {
        pageId: page.id,
        scope: measureDevWork('agent.scene.read-revision-scope', () =>
          revisionScope(canvas.document, page.id, graph, rootIds, precision, maxNodes),
        ),
      };
    return resolved.scope;
  };
  return {
    matches: () => scope() !== undefined,
    matchingNodes: () => scope()?.nodes,
    pageOf: (id) => {
      const current = scope();
      return current?.nodes.has(id) ? resolved?.pageId : undefined;
    },
    scopeRoots: (pageId) =>
      resolved?.pageId === pageId ? (scope()?.roots ?? []) : [],
    get pages() {
      return resolved && scope() ? [{ id: resolved.pageId }] : [];
    },
  };
}

interface LiveRevisionScope {
  readonly nodes: ReadonlyMap<string, BaseNode>;
  readonly roots: readonly string[];
}

/**
 * The requested page roots and every component set they render, walked over the live graph the
 * way `projectRenderScope` walks a document. `undefined` when a root is not a page root of this
 * page, a reference reaches a set on another page, or the scope holds what a fresh import of
 * the same state would change (a retained transform, a bound value awaiting materialization).
 */
function revisionScope(
  doc: CanvasSession['document'],
  pageId: string,
  graph: Pick<SceneGraphLike, 'getNode' | 'getChildIds'>,
  rootIds: readonly string[],
  precision: ProjectionPrecision,
  maxNodes: number,
): LiveRevisionScope | undefined {
  const nodes = new Map<string, BaseNode>();
  const roots: string[] = [];
  const bound: { pageId: string; node: BaseNode }[] = [];
  // Compact ids are document-wide. Legacy Yjs ids are page-local and the helper's
  // projection can represent a different copy, even at this exact replica revision.
  const hasOtherPages = doc.getPages().length > 1;
  const pageOwners = !doc.compactDocument && hasOtherPages
    ? doc.createNodePageLookup()
    : undefined;
  const isUnambiguous = (id: string) => {
    if (!pageOwners) return true;
    const owners = pageOwners(id);
    return owners.length === 1 && owners[0] === pageId;
  };
  const pageRoot = (id: string): string | undefined => {
    let node = graph.getNode(id);
    const seen = new Set<string>();
    while (node && node.parentId !== null) {
      if (seen.has(node.id) || seen.size >= maxNodes) return undefined;
      seen.add(node.id);
      node = graph.getNode(node.parentId);
    }
    return node?.id;
  };
  const queue: string[] = [];
  const include = (rootId: string): boolean => {
    if (nodes.has(rootId)) return true;
    if (nodes.size >= maxNodes) return false;
    roots.push(rootId);
    queue.push(rootId);
    while (queue.length) {
      const id = queue.pop()!;
      const node = graph.getNode(id);
      if (!node || nodes.has(id)) continue;
      const children = graph.getChildIds(id);
      // A page is a forest. This node, its children and the pending siblings
      // belong to one previously unvisited root. Check their size before
      // projecting attributes or starting a legacy cross-page ownership lookup.
      if (nodes.size + 1 + queue.length + children.length > maxNodes) return false;
      if (
        !isUnambiguous(id) ||
        !preservesRequestedTransform(node) ||
        !preservesPrintedNode(node, pageId, precision)
      ) return false;
      nodes.set(id, node);
      if (isBound(node)) bound.push({ pageId, node });
      for (let index = children.length - 1; index >= 0; index--) queue.push(children[index]!);
    }
    return true;
  };
  for (const id of rootIds) {
    if (graph.getNode(id)?.parentId !== null || !include(id)) return undefined;
  }
  // Component references are ids inside the instance-related components. Follow each one that
  // names a set on this page; one naming a set elsewhere needs the isolated scene.
  for (const node of nodes.values()) {
    for (const value of componentReferenceValues(node)) {
      const target = graph.getNode(value);
      if (target) {
        if (!isUnambiguous(value)) return undefined;
        const component = target.components.componentSet || target.components.componentVariant;
        if (component && !nodes.has(value)) {
          const root = pageRoot(value);
          if (root === undefined || !include(root)) return undefined;
        }
      } else if (hasOtherPages && doc.mayContainNode(value)) return undefined;
    }
  }
  if (bound.length) {
    const baseFontSize = doc.tokenStore.getBaseFontSize();
    if (canonicalNumber(baseFontSize) !== baseFontSize || !areValueSourcesMaterialized(doc, bound))
      return undefined;
  }
  return { nodes, roots };
}

const COMPONENT_REFERENCE_KEYS = [
  'instance',
  'instanceOverrides',
  'componentProperties',
  'componentPropertyDefs',
] as const;

function* componentReferenceValues(node: BaseNode): Generator<string> {
  const pending: unknown[] = COMPONENT_REFERENCE_KEYS.map(
    (key) => node.components[key],
  );
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === 'string') yield value;
    else if (value !== null && typeof value === 'object') {
      const children = Array.isArray(value) ? value : Object.values(value);
      for (const child of children) pending.push(child);
    }
  }
}

function isBound(node: BaseNode): boolean {
  return (
    !!node.components.valueSources ||
    !!node.components.instanceOverrides?.properties.length
  );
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
  source: CrystalDocument | Pick<LiveSceneSource, 'pageOf'>,
  pageId: string,
  roots: Iterable<string>,
): boolean {
  const pageOf =
    'pageOf' in source
      ? (id: string) => source.pageOf(id)
      : (id: string) => source.nodes.get(id)?.pageId;
  for (const id of roots) {
    const node = graph.getNode(id);
    if (
      pageOf(id) !== pageId ||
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
  request: Readonly<{ pageId?: string; rootIds: readonly string[]; document?: CrystalDocument }>,
  maxNodes: number,
  source: LiveSceneSource,
) {
  if (!canvas.binding.isCurrent()) return;
  const attached = attachedCanvasScene(canvas);
  if (!attached) return;
  const { page, graph } = attached;
  if (request.pageId !== undefined && request.pageId !== page.id) return;
  if (!request.rootIds.length) return;
  if (request.document && request.document.nodes.size > maxNodes) return;
  const nodes = source.matchingNodes();
  if (!nodes || nodes.size > maxNodes || source.pages.length !== 1) return;
  const selected = new Set(request.rootIds);
  if (!areIndependentFrameRoots(graph, source, page.id, selected)) return;
  const roots = graph.getRootIds().filter((id) => selected.has(id));
  return { graph, roots, nodes, sourceMatcher: source };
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
