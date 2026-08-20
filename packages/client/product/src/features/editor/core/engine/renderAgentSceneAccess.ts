/**
 * `SceneAccess` adapter — the host (apps/web) side of the render-agent's
 * dependency-inverted scene port. The render-agent (`@repo/ai`) never imports
 * yjs or `@repo/engine` at runtime; it consumes this sync port and we satisfy
 * it as a 1:1 pass-through to the ACTIVE page's `SceneGraph` (via the scene
 * store shim, the same way `stateProvider.getGraph()` resolves it) plus the
 * live `WorkspaceDoc`'s `TokenStore`.
 *
 * Node methods mirror `SceneGraph`'s public API exactly, so the adapter is a
 * thin forward. Variables are flattened from the `TokenStore`'s
 * `(setId, path) → Variable` shape into the engine-agnostic
 * `SceneAccessVariable` the facade expects (`id = setId:path`).
 *
 * Pages forward to `WorkspaceDoc`'s page registry (`getPages` / `addPage` /
 * `renamePage`) plus the per-user `useActivePageStore`. `setCurrentPageId`
 * drives that store; `useBootstrapWorkspace` re-points the scene shim on the
 * change, so node methods (which read the active graph) follow the new page.
 *
 * `commit(label, fn)` routes through `runWorkspaceAction` — the product's single
 * labeled-mutation boundary — so each mutating tool lands as one labeled undo
 * step.
 */

import {
  createComponentFromNodeOnGraph,
  createInstanceOnGraph,
  type SceneAccess,
  type SceneAccessVariable,
  type SceneAccessCollection,
  type SceneAccessPage,
  type SceneAccessViewport,
  type CommitFn,
  type BooleanOperation,
} from '@repo/ai/agent/render-agent';
import { hasComponent } from '@repo/engine/nodes';
import {
  combineNodesAsPath,
  duplicateNodes,
  flattenNodes,
  unwrapContainer,
  wrapInContainer,
  type PathCombineOperation,
} from '@repo/engine/operations';
import { serializeNodeToSvg } from '@repo/engine/svg-export';
import type { BaseNode, NodeComponents } from '@repo/engine/nodes';
// The FACADE keeps Figma's vocabulary (`getVariable`, `variableCollectionId`)
// because that is the API it shims; the ENGINE side of every one of these
// methods speaks this repo's own domain, which calls them Tokens.
import {
  createTokenId,
  type TokenStore,
  type Token,
  type TokenId,
  type TokenWriteRecord,
  type MaterializedToken,
  type TokenValue,
} from '@repo/engine/tokens';
import { generateId } from '@repo/shared';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { getCurrentDoc } from './currentDoc';

/**
 * Flat (Figma) boolean op → the engine's spelling.
 *
 * Keyed by the flat union rather than `string`, so a new operation on either
 * side fails to compile here instead of silently collapsing to a union.
 */
const ENGINE_COMBINE_OPERATION: Record<BooleanOperation, PathCombineOperation> =
  {
    UNION: 'union',
    SUBTRACT: 'subtract',
    INTERSECT: 'intersect',
    EXCLUDE: 'exclude',
  };

/**
 * Translate the host's pan-offset + scale viewport into the facade's world
 * center + zoom (and back). The host store is `{ x, y, scale }` where
 * `world = (screen - pan) / scale` (engine `screenToWorld`). The world point
 * under the SCREEN CENTER is therefore `(screenCenter - pan) / scale`. Zoom maps
 * directly to scale.
 *
 * Screen center uses the live canvas mount size (`useCanvasViewportSizeStore`,
 * fed by the canvas `ResizeObserver`) — the visible canvas area, not the full
 * window (which is panel-occluded). When the size hasn't been measured yet
 * (0×0, pre-mount), we fall back to treating the pan origin as the screen
 * center (centerX/Y = -pan/scale) so reads/writes still round-trip; this only
 * happens before the canvas mounts, never during a live agent run.
 */
function readHostViewport(): SceneAccessViewport {
  const { x, y, scale } = useViewportStore.getState();
  const { width, height } = useCanvasViewportSizeStore.getState();
  return {
    centerX: (width / 2 - x) / scale,
    centerY: (height / 2 - y) / scale,
    zoom: scale,
  };
}

function writeHostViewport(v: Partial<SceneAccessViewport>): void {
  const current = readHostViewport();
  const next: SceneAccessViewport = {
    centerX: v.centerX ?? current.centerX,
    centerY: v.centerY ?? current.centerY,
    zoom: v.zoom ?? current.zoom,
  };
  const { width, height } = useCanvasViewportSizeStore.getState();
  // Invert: pan = screenCenter - center * scale, scale = zoom.
  useViewportStore.getState().setViewport({
    x: width / 2 - next.centerX * next.zoom,
    y: height / 2 - next.centerY * next.zoom,
    scale: next.zoom,
  });
}

/** Flatten one set's variables into `SceneAccessVariable`s. */
function flattenSetTokens(
  setId: string,
  variables: ReadonlyMap<TokenId, MaterializedToken>,
  type: string | undefined,
  out: SceneAccessVariable[],
): void {
  for (const variable of variables.values()) {
    if (type !== undefined && variable.type !== type) continue;
    out.push({
      id: variable.id,
      setId,
      path: variable.path,
      name: variable.name,
      type: variable.type,
      value: variable.value,
    });
  }
}

/**
 * Read a variable by its store id.
 *
 * The facade's variable id IS the store's `TokenId` — the store keys by a
 * branded id and carries `setId`/`path` on the record, so there is nothing to
 * parse out of the id itself.
 */
function readToken(id: string): MaterializedToken | null {
  return getTokenStore()?.getToken(id as TokenId) ?? null;
}

/** Resolve the live TokenStore, or `null` when no doc is mounted. */
function getTokenStore(): TokenStore | null {
  return getCurrentDoc()?.tokenStore ?? null;
}

/**
 * Component-system writes (`createComponentFromNodeOnGraph` /
 * `createInstanceOnGraph`) are shared with the render-agent test fake — they
 * live in `@repo/ai`'s `render-agent/figma-api/componentOps` so the agent's
 * component model can't drift between the live host and the test double. See
 * that file's doc comments for the rationale + divergences from apps/web's
 * `createComponent` / `createInstanceSync`.
 */

/**
 * Build the `SceneAccess` the render-agent consumes. Stateless — every method
 * re-resolves the active graph / store at call time, so a page switch (which
 * re-points the scene store shim) is transparent to a running agent loop.
 */
export function createRenderAgentSceneAccess(): SceneAccess {
  return {
    // --- viewport (over the host's pan/zoom + canvas-size stores) ---
    getViewport: (): SceneAccessViewport => readHostViewport(),
    setViewport: (v) => writeHostViewport(v),

    // --- pages (over WorkspaceDoc's page registry + the active-page store) ---
    //
    // Node methods always resolve the ACTIVE page's graph via `requireGraph()`
    // (the scene-store shim). `setCurrentPageId` only has to drive the
    // `useActivePageStore` — `useBootstrapWorkspace` subscribes to it and
    // re-runs `attachSceneGraph(nextPage.sceneGraph)`, so every node method
    // transparently follows the new page with no extra wiring here.
    listPages: (): SceneAccessPage[] => {
      const doc = getCurrentDoc();
      if (!doc) return [];
      return doc.getPages().map((p) => ({ id: p.id, name: p.name }));
    },
    createPage: (name): SceneAccessPage => {
      const doc = getCurrentDoc();
      // `createPage` runs inside the mutating tool's `renderAgentCommit` atomic,
      // so the sync `doc.addPage` write coalesces into that one undo step. Does
      // NOT switch the active page (mirrors the facade contract).
      if (!doc) return { id: '', name };
      const id = doc.addPage(name);
      return { id, name };
    },
    renamePage: (id, name) => {
      getCurrentDoc()?.renamePage(id, name);
    },
    getCurrentPageId: () => useActivePageStore.getState().activePageId ?? '',
    setCurrentPageId: (id) => {
      // Drive the per-user active-page store; the scene shim re-points so the
      // running agent's node ops land on the new page's graph.
      useActivePageStore.getState().setActivePageId(id);
    },

    // --- reads (pass-through to the active SceneGraph) ---
    getNode: (id) => requireGraph().getNode(id),
    getChildren: (id) => requireGraph().getChildren(id),
    getChildIds: (parentId) => requireGraph().getChildIds(parentId),
    getRootIds: () => requireGraph().getRootIds(),
    getParent: (id) => requireGraph().getParent(id),
    getAllNodes: () => requireGraph().getAllNodes(),

    // --- component writes ---
    updateComponent: <K extends keyof NodeComponents>(
      id: string,
      key: K,
      patch: Partial<NonNullable<NodeComponents[K]>>,
    ) => requireGraph().updateComponent(id, key, patch),

    // --- collection items (fills / strokes / effects) ---
    insertCollectionItem: (id, key, item, index) =>
      requireGraph().insertCollectionItem(id, key, item as never, index),
    updateCollectionItem: (id, key, index, patch) =>
      requireGraph().updateCollectionItem(id, key, index, patch as never),
    removeCollectionItem: (id, key, index) =>
      requireGraph().removeCollectionItem(id, key, index),
    findCollectionItemIndex: (id, key, itemKey) =>
      requireGraph().findCollectionItemIndex(id, key, itemKey),

    // --- node CRUD + tree ---
    addNode: (node, parentId, index) =>
      requireGraph().addNode(node, parentId, index),
    removeNode: (id) => requireGraph().removeNode(id),
    moveNode: (id, newParentId, index) =>
      requireGraph().moveNode(id, newParentId, index),
    reorderChildren: (parentId, newOrder) =>
      requireGraph().reorderChildren(parentId, newOrder),
    updateNode: (id, patch: Partial<Pick<BaseNode, 'name' | 'type'>>) =>
      requireGraph().updateNode(id, patch),

    // --- higher-level structure ops (engine/operations) ---
    // Pass-throughs to the engine's atomic operations so the facade reuses their
    // world-position preservation, wrapper-frame fill clearing, and
    // `canAcceptChild` validation. Each runs inside the mutating tool's
    // `renderAgentCommit` (one labeled undo step).
    wrapInContainer: (nodeIds) => wrapInContainer(requireGraph(), nodeIds, 'frame'),
    unwrapContainer: (containerId) => unwrapContainer(requireGraph(), containerId),
    flattenNodes: (ids) => flattenNodes(requireGraph(), ids),
    booleanCombineNodes: (operation, ids) =>
      combineNodesAsPath(requireGraph(), ids, ENGINE_COMBINE_OPERATION[operation]),
    cloneTree: (id) => duplicateNodes(requireGraph(), [id])[0] ?? null,

    // --- component system ops (essential createComponent / createInstance writes,
    //     shared verbatim with the test fake; no selection side effects) ---
    createComponentFromNode: (nodeId) =>
      createComponentFromNodeOnGraph(requireGraph(), nodeId),
    createInstance: (componentId, x, y) =>
      createInstanceOnGraph(requireGraph(), componentId, x, y),

    // --- image registry (over WorkspaceDoc's image store) ---
    // `addImage` runs inside the mutating tool's `renderAgentCommit` atomic, so
    // the registry write coalesces into that one undo step alongside the fill.
    addImage: (hash, bytes) => {
      getCurrentDoc()?.addImage(hash, bytes);
    },
    getImage: (hash) => getCurrentDoc()?.getImage(hash) ?? null,

    // --- export ---
    // SVG: pure document-model render over the active page's graph (the engine
    // exporter, imported here in the host — never inside `@repo/ai`). It
    // serializes ONE root per document, so a multi-root request has no faithful
    // answer: merging documents needs shared `defs`, one id space and a unioned
    // viewBox, which only the exporter itself can produce.
    //
    // `exportNodeImage` is deliberately absent: raster export needs a live
    // renderer surface, and the facade drops `figma.exportImage` when the host
    // omits it, so `export_image` returns its documented error instead of a
    // wrong picture.
    renderNodesToSVG: (ids) => {
      const graph = requireGraph();
      const roots = ids.filter((id) => graph.getNode(id) != null);
      if (roots.length === 0) return '';
      if (roots.length > 1) {
        throw new Error(
          'renderNodesToSVG: the engine exporter serializes a single root; multi-root export is not implemented',
        );
      }
      const result = serializeNodeToSvg(graph, roots[0]!);
      return result.ok ? result.svg : '';
    },

    // --- variables (flattened from the live TokenStore) ---
    listVariables: (type) => {
      const store = getTokenStore();
      if (!store) return [];
      const out: SceneAccessVariable[] = [];
      for (const set of store.getSets().values()) {
        flattenSetTokens(set.id, set.tokens, type, out);
      }
      return out;
    },
    getVariable: (id) => {
      const variable = readToken(id);
      if (!variable) return null;
      return {
        id: variable.id,
        setId: variable.setId,
        path: variable.path,
        name: variable.name,
        type: variable.type,
        value: variable.value,
      };
    },
    listVariableCollections: (): SceneAccessCollection[] => {
      const store = getTokenStore();
      if (!store) return [];
      // A facade "collection" maps onto an engine VariableSet (the same mapping
      // the read side uses: `variableCollectionId === setId`).
      return [...store.getSets().values()].map((set) => ({ id: set.id, name: set.name }));
    },
    getVariableCollection: (id): SceneAccessCollection | null => {
      const set = getTokenStore()?.getSet(id);
      return set ? { id: set.id, name: set.name } : null;
    },

    // --- variable writes (over the live TokenStore + node bindings) ---
    createVariableCollection: (name): SceneAccessCollection => {
      const id = generateId();
      getTokenStore()?.addSet({ id, name, tokens: {} });
      return { id, name };
    },
    deleteVariableCollection: (id) => {
      getTokenStore()?.removeSet(id);
    },
    createVariable: (setId, path, type, source): SceneAccessVariable | null => {
      const store = getTokenStore();
      if (!store || !store.getSet(setId)) return null;
      const id = createTokenId();
      const variable: TokenWriteRecord = {
        id,
        setId,
        path,
        name: path,
        type: type as Token['type'],
        value: buildTokenValue(type, source),
      };
      if (!store.setToken(setId, id, variable).ok) return null;
      return { id, setId, path, name: path, type, value: variable.value };
    },
    setVariableValue: (id, source) => {
      const store = getTokenStore();
      const existing = readToken(id);
      if (!store || !existing) return;
      store.setToken(existing.setId, existing.id, {
        ...existing,
        value: buildTokenValue(existing.type, source),
      });
    },
    deleteVariable: (id) => {
      getTokenStore()?.removeToken(id as TokenId);
    },
    // `bindingKey` is the production structured `bindingTargetKey` resolved by
    // the facade (e.g. 'appearance:opacity', 'fill:<key>:paint') — written
    // verbatim as the `valueSources` map key so the propagation pass's
    // `parseBindingTargetKey` round-trips it.
    //
    // A binding is a value source that happens to be a pure reference, so the
    // path is written in the engine's `{path}` reference syntax. The expected
    // type is not carried: the source resolves against the store, which owns
    // the variable's real type.
    bindVariableToNode: (nodeId, bindingKey, variablePath, _expectedType) => {
      const graph = requireGraph();
      const node = graph.getNode(nodeId);
      if (!node) return;
      const existing = hasComponent(node, 'valueSources')
        ? node.components.valueSources.sources
        : {};
      graph.updateComponent(nodeId, 'valueSources', {
        sources: { ...existing, [bindingKey]: { source: `{${variablePath}}` } },
      });
    },
  };
}

/**
 * Build an engine `TokenValue` from a facade-supplied engine `type` +
 * `source` string. The token model stores every primitive value as
 * `{ type, source }` (source-as-string AST), so the source — already
 * serialized by the facade (`rgba(…)`, '8', 'true', …) — is stored verbatim
 * and `parseSource` dispatches at resolve time.
 */
function buildTokenValue(type: string, source: string): TokenValue {
  return { type, source } as TokenValue;
}

/**
 * Labeled write-batch callback the render-agent runs mutating tools inside, so
 * each mutating tool call is one labeled undo step.
 *
 * Routed through `runWorkspaceAction` — the product's single labeled-mutation
 * boundary — rather than opening `doc.atomic` here. The runner is the only
 * public labeled-action boundary in this codebase, and an architecture
 * invariant in `@repo/workspace` enforces that.
 *
 * Falls back to running `fn` directly when no doc is mounted (an init race that
 * should not occur during a live agent run).
 */
export const renderAgentCommit: CommitFn = async (label, fn) => {
  const doc = getCurrentDoc();
  if (doc) await runWorkspaceAction(doc, label, () => fn());
  else await fn();
};
