import {
  applyPatch,
  ATTR_BY_NAME,
  childrenOf,
  crystalNodeFromBaseNode,
  diff,
  documentEquals,
  fromWorkspaceRenderScope,
  nodesInDocumentOrder,
  opNodeId,
  parentKey,
  type CrystalDocument,
  type CrystalNode,
  type CrystalPatch,
  type CrystalPatchOp,
} from '@repo/crystal-format';
import {
  materializeRasterScene,
  requestedRasterSceneRoots,
  type RasterScene,
  type RasterSceneOutcome,
  type RasterSceneScope,
} from '@repo/design-render/rasterScene';
import type { BaseNode } from '@repo/engine/nodes';
import { isInComponentDefinitionByLookup } from '@repo/engine/scene';
import { createCacheScope } from '@repo/shared';
import { areValueSourcesMaterialized } from '@repo/workspace';
import {
  agentSceneSourceMatcher,
  areIndependentFrameRoots,
} from './matchLiveAgentScene';

type GeometryView = Pick<RasterScene, 'graph' | 'roots' | 'diagnostics'> & {
  readonly scopedNodes?: ReadonlyMap<string, BaseNode>;
};

export type GeometrySceneOutcome =
  | Extract<RasterSceneOutcome, { ok: false }>
  | { readonly ok: true; readonly scene: GeometryView };

interface RetainedScene {
  documentId: string;
  scope: RasterSceneScope;
  scene: RasterScene;
  view: GeometryView;
  writes: number;
  sourceUnits: number;
}

type Certification = 'touched' | 'scope';

const COMPONENT_SYSTEM = new Set<string>([
  'componentSet',
  'componentVariant',
  'componentLayer',
  'componentPropertyDefs',
  'componentPropertyRefs',
  'componentProperties',
  'instance',
  'instanceOverrides',
]);

/** The engine components a `set` op writes or clears. */
function setComponents(op: Extract<CrystalPatchOp, { op: 'set' }>) {
  return [...Object.keys(op.attrs), ...op.unset].map(
    (key) => ATTR_BY_NAME.get(key)?.component,
  );
}

/** How much of the scope a patch can have changed. Ops whose effects reach beyond the
 * nodes they name (Tokens, pages, component definitions and their instances, page roots)
 * need the whole requested scope re-certified; ordinary node edits only their own nodes. */
function certificationFor(
  scene: RasterScene,
  before: CrystalDocument,
  next: CrystalDocument,
  patch: CrystalPatch,
): Certification {
  const graph = scene.graph;
  const added = new Set<string>();
  const ancestry = new Map<string, boolean>();
  const linked = (id: string | null | undefined): boolean => {
    if (id === null || id === undefined) return true;
    if (added.has(id)) return false;
    const node = graph.getNode(id);
    return (
      !node ||
      !!node.components.instance ||
      !!node.components.componentSet ||
      isInComponentDefinitionByLookup(
        id,
        (key) => graph.getNode(key),
        (key) => graph.getNode(key)?.parentId,
        ancestry,
      )
    );
  };
  const reachesBeyond = patch.some((op) => {
    switch (op.op) {
      case 'add':
        added.add(op.node.id);
        return (
          linked(op.node.parentId) ||
          Object.keys(op.node.attrs).some((key) =>
            COMPONENT_SYSTEM.has(ATTR_BY_NAME.get(key)?.component ?? ''),
          )
        );
      case 'move':
        return (
          linked(op.parentId) ||
          linked(op.id) ||
          linked(before.nodes.get(op.id)?.parentId)
        );
      case 'remove':
        return linked(op.id) || linked(before.nodes.get(op.id)?.parentId);
      case 'reorder':
        return linked(op.parentId);
      case 'set':
        return (
          linked(op.id) ||
          setComponents(op).some((name) => COMPONENT_SYSTEM.has(name ?? ''))
        );
      case 'text':
        return linked(op.id);
      default:
        return true;
    }
  });
  return reachesBeyond || !samePages(before, next) ? 'scope' : 'touched';
}

function samePages(a: CrystalDocument, b: CrystalDocument): boolean {
  return (
    a.version === b.version &&
    a.baseFontSize === b.baseFontSize &&
    JSON.stringify(a.pages) === JSON.stringify(b.pages)
  );
}

/**
 * Certify a patch the retained workspace already matched `before` for by projecting only the
 * nodes and sibling lists it names. `diff` cannot express every difference (a removed text
 * body), so nodes whose text presence changed are compared too.
 */
function certifyTouched(
  scene: RasterScene,
  before: CrystalDocument,
  next: CrystalDocument,
  patch: CrystalPatch,
): ReadonlyMap<string, BaseNode> | undefined {
  const graph = scene.graph;
  const ids = new Set<string>();
  const parents = new Set<string>();
  const subtree = (doc: CrystalDocument, id: string) => {
    const stack = [id];
    while (stack.length) {
      const current = stack.pop()!;
      ids.add(current);
      parents.add(current);
      for (const child of childrenOf(doc, parentKey(scene.pageId, current)))
        stack.push(child);
    }
  };
  for (const op of patch) {
    const id = opNodeId(op);
    if (op.op === 'reorder' && op.parentId !== null) parents.add(op.parentId);
    if (id === null) continue;
    const previous = before.nodes.get(id)?.parentId;
    const current = next.nodes.get(id)?.parentId;
    if (previous) parents.add(previous);
    if (current) parents.add(current);
    // A move or theme change re-resolves inherited value sources below it.
    if (
      op.op === 'add' ||
      op.op === 'move' ||
      (op.op === 'set' &&
        setComponents(op).some((name) => name === 'themeOverrides'))
    )
      subtree(next, id);
    else if (op.op === 'remove') subtree(before, id);
    else ids.add(id);
  }
  for (const node of next.nodes.values()) {
    if (
      (before.nodes.get(node.id)?.text ?? null) !== null &&
      node.text === null
    )
      ids.add(node.id);
  }
  let rounded = false;
  const projected = new Map<string, CrystalNode>();
  const expected = new Map<string, CrystalNode>();
  const bound: { pageId: string; node: BaseNode }[] = [];
  for (const id of ids) {
    const want = next.nodes.get(id);
    const node = graph.getNode(id);
    if (!want !== !node) return;
    if (!want || !node) continue;
    expected.set(id, want);
    projected.set(
      id,
      crystalNodeFromBaseNode(
        node,
        scene.pageId,
        () => {
          rounded = true;
        },
        'geometry',
      ),
    );
    if (node.components.valueSources)
      bound.push({ pageId: scene.pageId, node });
  }
  if (rounded) return;
  const slice = (
    nodes: Map<string, CrystalNode>,
    children: (id: string) => readonly string[],
  ): CrystalDocument => ({
    version: next.version,
    baseFontSize: next.baseFontSize,
    tokenSets: [],
    themeGroups: [],
    pages: next.pages,
    nodes,
    childOrder: new Map(
      [...parents].map((id) => [
        parentKey(scene.pageId, id),
        [...children(id)],
      ]),
    ),
  });
  if (
    !documentEquals(
      slice(projected, (id) => graph.getChildIds(id)),
      slice(expected, (id) => childrenOf(next, parentKey(scene.pageId, id))),
    ) ||
    (bound.length && !areValueSourcesMaterialized(scene.workspace, bound))
  )
    return;
  const nodes = new Map<string, BaseNode>();
  for (const requested of nodesInDocumentOrder(next)) {
    const node = graph.getNode(requested.id);
    if (!node) return;
    nodes.set(node.id, node);
  }
  return nodes;
}

async function update(
  previous: RetainedScene,
  documentId: string,
  next: RasterSceneScope,
  maxNodes: number,
  sourceLength: number,
  maxSourceUnits: number,
): Promise<RetainedScene | undefined> {
  const { scene } = previous;
  if (
    previous.documentId !== documentId ||
    next.document.pages.length !== 1 ||
    next.document.pages[0]?.id !== scene.pageId ||
    next.document.nodes.size > maxNodes ||
    scene.graph.getAllNodes().size > maxNodes ||
    next.pageId !== previous.scope.pageId
  )
    return;

  const sameSelection =
    next.rootIds.length === previous.scope.rootIds.length &&
    next.rootIds.every((id, index) => id === previous.scope.rootIds[index]);
  const independentRoots = () =>
    next.rootIds.length > 0 &&
    areIndependentFrameRoots(
      scene.graph,
      next.document,
      scene.pageId,
      next.rootIds,
    );
  if (!sameSelection && !independentRoots()) return;

  // Other boards may still be resident between requests. Diff only the requested
  // layout islands, and certify their complete source and value environment below.
  const before = sameSelection
    ? previous.scope.document
    : fromWorkspaceRenderScope(scene.workspace, next, undefined, 'geometry');
  const patch = diff(before, next.document);
  if (!patch.length) {
    // The format diff omits e.g. page reorder and removal of a text body.
    if (!documentEquals(before, next.document)) return;
    if (sameSelection) return previous;
  }
  const writes = previous.writes + patch.length;
  // Charge the whole source for each applied patch. This bounds retained strings
  // even when a later request selects just one board and supplies a large payload.
  const sourceUnits = previous.sourceUnits + (patch.length ? sourceLength : 0);
  if (writes > maxNodes || sourceUnits > maxSourceUnits) return;
  const additions = patch.filter((op) => op.op === 'add').length;
  if (
    additions &&
    (scene.graph.getAllNodes().size + additions > maxNodes ||
      (sameSelection && !independentRoots()))
  )
    return;
  const certification = certificationFor(scene, before, next.document, patch);
  if (patch.length) {
    const applied = await applyPatch(scene.workspace, patch, {
      label: 'Isolated geometry',
      authority: { kind: 'user' },
    });
    if (applied.rejected.length) return;
  }
  // `before` is exactly what the workspace held for this scope, so a patch confined to
  // ordinary nodes needs only those nodes re-certified against the request.
  const scopedNodes =
    certification === 'touched' && patch.length
      ? certifyTouched(scene, before, next.document, patch)
      : agentSceneSourceMatcher(
          { document: scene.workspace },
          next,
          'geometry',
        ).matchingNodes();
  if (!scopedNodes) return;
  // Certification reads the new document in paint order, including nested selections.
  const wanted = new Set(requestedRasterSceneRoots(next, scene.pageId));
  const roots: string[] = [];
  for (const id of scopedNodes.keys()) {
    if (wanted.delete(id)) roots.push(id);
    if (!wanted.size) break;
  }
  if (!roots.length) return;
  return {
    documentId,
    scope: next,
    scene,
    writes,
    sourceUnits,
    view: {
      graph: scene.graph,
      roots,
      diagnostics: scene.diagnostics,
      scopedNodes,
    },
  };
}

/** One private workspace per worker. Bound both resident nodes and accumulated
 * writes, including their source payloads. Eight million UTF-16 code units
 * allow small edits across boards without retaining arbitrarily large rich text
 * or vector payloads. Larger requests still get an ordinary fresh measurement. */
export function createRetainedGeometryScene(maxSourceUnits = 8 * 1024 * 1024) {
  const lifetime = createCacheScope();
  const retained = lifetime.slot<RetainedScene | undefined>(undefined);

  async function read<T>(
    documentId: string,
    scope: RasterSceneScope,
    maxNodes: number,
    sourceLength: number,
    consume: (outcome: GeometrySceneOutcome) => Promise<T>,
  ): Promise<T> {
    if (lifetime.disposed)
      throw new Error('Isolated geometry session is disposed');
    const previous = retained.current;
    lifetime.clear();
    const generation = lifetime.capture();
    let scene = previous?.scene;
    try {
      let current: RetainedScene | undefined;
      if (previous) {
        try {
          current = await update(
            previous,
            documentId,
            scope,
            maxNodes,
            sourceLength,
            maxSourceUnits,
          );
        } catch {
          // Only a fresh import may report an error for the original source.
        }
      }
      if (!current || !scene) {
        const replaced = scene;
        scene = undefined;
        await replaced?.dispose();
        const fresh = await materializeRasterScene(scope, maxNodes);
        if (!fresh.ok) return await consume(fresh);
        scene = fresh.scene;
        current = {
          documentId,
          scope,
          scene,
          view: scene,
          writes: 0,
          sourceUnits: sourceLength,
        };
      }
      const result = await consume({ ok: true, scene: current.view });
      if (
        lifetime.isCurrent(generation) &&
        current.sourceUnits <= maxSourceUnits &&
        scope.document.pages.length === 1 &&
        !scene.diagnostics.length
      ) {
        scene.workspace.undo.clear();
        retained.current = current;
        scene = undefined;
      }
      return result;
    } finally {
      await scene?.dispose();
    }
  }

  return {
    read,
    async dispose() {
      const previous = retained.current;
      lifetime.dispose();
      await previous?.scene.dispose();
    },
  };
}
