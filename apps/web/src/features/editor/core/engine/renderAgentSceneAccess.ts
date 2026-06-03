/**
 * `SceneAccess` adapter — the host (apps/web) side of the render-agent's
 * dependency-inverted scene port. The render-agent (`@repo/ai`) never imports
 * yjs or `@repo/engine` at runtime; it consumes this sync port and we satisfy
 * it as a 1:1 pass-through to the ACTIVE page's `SceneGraph` (via the scene
 * store shim, the same way `stateProvider.getGraph()` resolves it) plus the
 * live `WorkspaceDoc`'s `VariableStore`.
 *
 * Node methods mirror `SceneGraph`'s public API exactly, so the adapter is a
 * thin forward. Variables are flattened from the `VariableStore`'s
 * `(setId, path) → Variable` shape into the engine-agnostic
 * `SceneAccessVariable` the facade expects (`id = setId:path`).
 *
 * Pages forward to `WorkspaceDoc`'s page registry (`getPages` / `addPage` /
 * `renamePage`) plus the per-user `useActivePageStore`. `setCurrentPageId`
 * drives that store; `useBootstrapWorkspace` re-points the scene shim on the
 * change, so node methods (which read the active graph) follow the new page.
 *
 * `commit(label, fn)` routes through the active `WorkspaceDoc.atomic` (read at
 * call time from `currentDoc.ts`) so each mutating tool lands as one labeled
 * undo step — identical to `stateProvider.commit`.
 */

import type {
  SceneAccess,
  SceneAccessVariable,
  SceneAccessCollection,
  SceneAccessPage,
  SceneAccessViewport,
  CommitFn,
} from '@repo/ai/agent/render-agent';
import { createNode, hasComponent } from '@repo/engine/nodes';
import { applyComponentSetWrap } from '@repo/engine/scene';
import { duplicateNodes, unwrapContainer, wrapInContainer } from '@repo/engine/operations';
import type { SceneGraph } from '@repo/engine/scene';
import type { BaseNode, NodeComponents, VariableBinding } from '@repo/engine/nodes';
import type { VariableStore, Variable, AnyVariableValue } from '@repo/engine/variables';
import { generateId } from '@repo/shared';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { getCurrentDoc } from './currentDoc';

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

/** Flatten one set's `(path → Variable)` map into `SceneAccessVariable`s. */
function flattenSetVariables(
  setId: string,
  variables: Record<string, Variable>,
  type: string | undefined,
  out: SceneAccessVariable[],
): void {
  for (const [path, variable] of Object.entries(variables)) {
    if (type !== undefined && variable.type !== type) continue;
    out.push({
      id: `${setId}:${path}`,
      setId,
      path,
      name: variable.name,
      type: variable.type,
      value: variable.value,
    });
  }
}

/**
 * Split a `SceneAccessVariable` id (`setId:path`) back into its parts. The
 * path itself may contain `:`-free segments separated by `.`; the set id is the
 * portion before the FIRST `:`, the path is everything after.
 */
function parseVariableId(id: string): { setId: string; path: string } | null {
  const sep = id.indexOf(':');
  if (sep < 0) return null;
  return { setId: id.slice(0, sep), path: id.slice(sep + 1) };
}

/** Resolve the live VariableStore, or `null` when no doc is mounted. */
function getVariableStore(): VariableStore | null {
  return getCurrentDoc()?.variableStore ?? null;
}

/**
 * Turn `nodeId` into a component over `graph`, returning the wrapping
 * ComponentSet's id (our model's "component"). Reproduces the ESSENTIAL writes
 * of apps/web's `createComponent` `_op` (wrap → ComponentSet flags → name the
 * variant 'Default') minus its zustand-store / selection side effects, so an
 * agent run never disturbs the user's selection.
 *
 * Shared verbatim with the render-agent test fake (`_fakeSceneAccess.ts`) — both
 * run over a `SceneGraph` and compose the same engine primitives, so the agent's
 * component model can't drift between the live host and the test double.
 *
 * Divergence from apps/web `createComponent`: no eligibility gating
 * (`componentable` / already-component / inside-component) — the facade tool
 * surfaces failures via `getNodeById` null-checks, and the agent works on nodes
 * it just created. A single frame becomes the variant in place; anything else is
 * wrapped in a frame first (mirrors the `_op`'s `singleFrame` branch).
 */
function createComponentFromNodeOnGraph(graph: SceneGraph, nodeId: string): string | null {
  const node = graph.getNode(nodeId);
  if (!node) return null;

  const componentName = node.name;
  const singleFrame = hasComponent(node, 'children');
  const componentNodeId = singleFrame ? nodeId : wrapInContainer(graph, [nodeId], 'frame');
  if (componentNodeId === null) return null;

  // Wrap the variant in a ComponentSet FIRST, then apply the flags — the variant
  // must not carry its `component` flag before the wrapping frame is a
  // ComponentSet, or the "variants only live inside a set" rule blocks the move.
  const setId = wrapInContainer(graph, [componentNodeId], 'frame');
  if (setId === null) return null;
  applyComponentSetWrap(setId, componentNodeId, (id, key, value) =>
    graph.updateComponent(id, key, value),
  );

  graph.updateNode(componentNodeId, { name: 'Default' });
  graph.updateNode(setId, { name: componentName !== 'frame' ? componentName : 'Component' });
  return setId;
}

/**
 * Create an instance of the ComponentSet `componentId` at `(x, y)` over `graph`,
 * returning the instance node id. Reproduces the ESSENTIAL writes of apps/web's
 * `createInstanceSync` (create a frame sized to the default variant, flag it as
 * an `instance` whose `mainComponentId` is the set) minus its selection write
 * and `insertAtWorldPoint` drop-target resolution — the agent places instances
 * at the document root by absolute coordinates.
 *
 * Shared verbatim with the test fake. Divergence from `createInstanceSync`: no
 * `insertAtWorldPoint` (root placement, no auto-parenting); no selection update.
 */
function createInstanceOnGraph(
  graph: SceneGraph,
  componentId: string,
  x: number,
  y: number,
): string | null {
  const setNode = graph.getNode(componentId);
  if (!setNode || !hasComponent(setNode, 'componentSet')) return null;

  const variantId = setNode.components.componentSet.defaultVariantId;
  const variant = graph.getNode(variantId);
  if (!variant) return null;

  const { width, height } = variant.components.transform;
  const instance = createNode('frame', {
    transform: { x, y, width, height },
    fills: { fills: [] },
  });
  instance.name = setNode.name;
  graph.addNode(instance, null);
  graph.updateComponent(instance.id, 'instance', {
    mainComponentId: componentId,
    activeVariantId: variantId,
  });
  return instance.id;
}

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
    cloneTree: (id) => duplicateNodes(requireGraph(), [id])[0] ?? null,

    // --- component system ops (essential createComponent / createInstance writes,
    //     shared verbatim with the test fake; no selection side effects) ---
    createComponentFromNode: (nodeId) =>
      createComponentFromNodeOnGraph(requireGraph(), nodeId),
    createInstance: (componentId, x, y) =>
      createInstanceOnGraph(requireGraph(), componentId, x, y),

    // --- variables (flattened from the live VariableStore) ---
    listVariables: (type) => {
      const store = getVariableStore();
      if (!store) return [];
      const out: SceneAccessVariable[] = [];
      for (const set of store.getSets().values()) {
        flattenSetVariables(set.id, set.variables, type, out);
      }
      return out;
    },
    getVariable: (id) => {
      const store = getVariableStore();
      if (!store) return null;
      const parsed = parseVariableId(id);
      if (!parsed) return null;
      const variable = store.getVariable(parsed.setId, parsed.path);
      if (!variable) return null;
      return {
        id,
        setId: parsed.setId,
        path: parsed.path,
        name: variable.name,
        type: variable.type,
        value: variable.value,
      };
    },
    listVariableCollections: (): SceneAccessCollection[] => {
      const store = getVariableStore();
      if (!store) return [];
      // A facade "collection" maps onto an engine VariableSet (the same mapping
      // the read side uses: `variableCollectionId === setId`).
      return [...store.getSets().values()].map((set) => ({ id: set.id, name: set.name }));
    },
    getVariableCollection: (id): SceneAccessCollection | null => {
      const set = getVariableStore()?.getSet(id);
      return set ? { id: set.id, name: set.name } : null;
    },

    // --- variable writes (over the live VariableStore + node bindings) ---
    createVariableCollection: (name): SceneAccessCollection => {
      const id = generateId();
      getVariableStore()?.addSet({ id, name, variables: {} });
      return { id, name };
    },
    deleteVariableCollection: (id) => {
      getVariableStore()?.removeSet(id);
    },
    createVariable: (setId, path, type, source): SceneAccessVariable | null => {
      const store = getVariableStore();
      if (!store || !store.getSet(setId)) return null;
      const variable: Variable = {
        name: path,
        type: type as Variable['type'],
        value: buildVariableValue(type, source),
      };
      store.setVariable(setId, path, variable);
      return {
        id: `${setId}:${path}`,
        setId,
        path,
        name: path,
        type,
        value: variable.value,
      };
    },
    setVariableValue: (id, source) => {
      const store = getVariableStore();
      if (!store) return;
      const parsed = parseVariableId(id);
      if (!parsed) return;
      const existing = store.getVariable(parsed.setId, parsed.path);
      if (!existing) return;
      store.setVariable(parsed.setId, parsed.path, {
        ...existing,
        value: buildVariableValue(existing.type, source),
      });
    },
    deleteVariable: (id) => {
      const store = getVariableStore();
      if (!store) return;
      const parsed = parseVariableId(id);
      if (!parsed) return;
      store.removeVariable(parsed.setId, parsed.path);
    },
    bindVariableToNode: (nodeId, bindingKey, variablePath, expectedType) => {
      // `bindingKey` is the production structured `bindingTargetKey` resolved by
      // the facade (e.g. 'appearance:opacity', 'fill:<key>:paint') — written
      // verbatim as the `variableBindings` map key so apps/web propagation's
      // `parseBindingTargetKey` round-trips it.
      const graph = requireGraph();
      const node = graph.getNode(nodeId);
      if (!node) return;
      const existing = hasComponent(node, 'variableBindings')
        ? node.components.variableBindings.bindings
        : {};
      const binding: VariableBinding = { variablePath, expectedType };
      graph.updateComponent(nodeId, 'variableBindings', {
        bindings: { ...existing, [bindingKey]: binding },
      });
    },
  };
}

/**
 * Build an engine `AnyVariableValue` from a facade-supplied engine `type` +
 * `source` string. The token model stores every primitive value as
 * `{ type, source }` (source-as-string AST), so the source — already
 * serialized by the facade (`rgba(…)`, '8', 'true', …) — is stored verbatim
 * and `parseSource` dispatches at resolve time.
 */
function buildVariableValue(type: string, source: string): AnyVariableValue {
  return { type, source } as AnyVariableValue;
}

/**
 * Labeled write-batch callback the render-agent runs mutating tools inside.
 * Routes through the active `WorkspaceDoc.atomic` so each mutating tool call is
 * one labeled undo step. Falls back to running `fn` directly if the doc hasn't
 * mounted yet (guards init races; shouldn't happen during a live agent run).
 */
export const renderAgentCommit: CommitFn = async (label, fn) => {
  const doc = getCurrentDoc();
  if (doc) await doc.atomic(label, fn);
  else await fn();
};
