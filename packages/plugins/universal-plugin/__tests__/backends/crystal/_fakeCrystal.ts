import type { CrystalRichNode, CrystalSurface } from '../../../src/backends/crystal/surface';

/**
 * A PURE in-memory {@link CrystalSurface} — the crystal equivalent of `_fakeFigma` /
 * `_fakePenpot`. Underscore-prefixed so vitest's test discovery ignores it.
 *
 * crystal is a DEFERRED / async-command host: the adapter buffers every mutation
 * during the engine's sync apply pass and drains the buffer into awaited
 * `surface.*` calls in `flush`. This fake records those calls into a live
 * `nodes` array so a test can assert what the adapter ACTUALLY sent.
 *
 * It NEVER converts paints. `insertNode` stores whatever `components` bag the
 * adapter handed it (the real `crystalConverter` already produced the crystal
 * fill/stroke shapes), so the assertions verify the REAL converter, not a fake
 * stand-in. Reads (`getNodeSnapshot` / `getSelection`) come from a seedable
 * store so an edit stream can hydrate + target pre-existing nodes.
 */

/** A crystal snapshot as `getNodeSnapshot` returns it (no `id` — the caller keys by id). */
export type CrystalSnapshot = NonNullable<ReturnType<CrystalSurface['getNodeSnapshot']>>;

/** A seedable node: a snapshot plus the id it is stored under. */
export type SeedNode = CrystalSnapshot & { id: string };

/** One recorded node the fake materialized from an `insertNode` call. */
export interface RecordedNode {
  id: string;
  type: string;
  name?: string;
  components: Record<string, unknown>;
  parentId: string | null;
}

/** One recorded `updateComponent` call — lets a test prove a fresh create used NO per-component write. */
export interface UpdateComponentCall {
  nodeId: string;
  key: string;
  patch: Record<string, unknown>;
}

/** One recorded `setInstanceProperty` call — a DESIGN component-property write (not the ECS bag). */
export interface SetInstancePropertyCall {
  nodeId: string;
  defId: string;
  value: string | boolean;
}

export interface FakeCrystal {
  surface: CrystalSurface;
  /** Live array of every node materialized via `insertNode` (post-flush). */
  nodes: RecordedNode[];
  /** Every `updateComponent` the adapter sent — empty for a fresh NEW-node create. */
  updateComponentCalls: UpdateComponentCall[];
  /** Every `setInstanceProperty` (DESIGN component-property write) the adapter sent. */
  setInstancePropertyCalls: SetInstancePropertyCall[];
  /** The node-id lists the adapter asked to be combined into a component set. */
  createComponentSetCalls: string[][];
  createInstanceCalls: Parameters<CrystalSurface['createInstance']>[0][];
  removeNodeCalls: string[][];
  moveNodeCalls: Parameters<CrystalSurface['moveNode']>[0][];
  updateNodeCalls: Parameters<CrystalSurface['updateNode']>[0][];
  replaceCollectionItemsCalls: Parameters<CrystalSurface['replaceCollectionItems']>[0][];
  setTextContentCalls: Parameters<CrystalSurface['setTextContent']>[0][];
  variableSets: Array<{ id: string; name: string }>;
  variables: Array<{ id: string; setId: string; name: string; value: Parameters<CrystalSurface['createVariable']>[0]['value'];
  }>;
  privatePluginData: Array<Parameters<CrystalSurface['setPrivatePluginData']>[0]>;
  sharedPluginData: Array<Parameters<CrystalSurface['setSharedPluginData']>[0]>;
  /** Register a pre-existing node so `getNodeSnapshot(id)` resolves it (hydrate / resolveExisting). */
  seed(node: SeedNode): void;
  /** Set what `getSelection()` returns. */
  setSelection(ids: readonly string[]): void;
  /** Register a RICH existing node so `getNodeRich` / `findAll` / `getSelectionRich` resolve it (R1). */
  seedRich(node: CrystalRichNode): void;
  /** Set the id `getPageRoot()` resolves (a seeded rich node), or `null` for an empty page. */
  setPageRoot(id: string | null): void;
}

export function createFakeCrystal(): FakeCrystal {
  const nodes: RecordedNode[] = [];
  const updateComponentCalls: UpdateComponentCall[] = [];
  const setInstancePropertyCalls: SetInstancePropertyCall[] = [];
  const createComponentSetCalls: string[][] = [];
  const createInstanceCalls: Parameters<CrystalSurface['createInstance']>[0][] = [];
  let minted = 0;
  const removeNodeCalls: string[][] = [];
  const moveNodeCalls: Parameters<CrystalSurface['moveNode']>[0][] = [];
  const updateNodeCalls: Parameters<CrystalSurface['updateNode']>[0][] = [];
  const replaceCollectionItemsCalls: Parameters<CrystalSurface['replaceCollectionItems']>[0][] = [];
  const setTextContentCalls: Parameters<CrystalSurface['setTextContent']>[0][] = [];
  const variableSets: Array<{ id: string; name: string }> = [];
  const variables: Array<{ id: string; setId: string; name: string; value: Parameters<CrystalSurface['createVariable']>[0]['value'];
  }> = [];
  const privatePluginData: Array<Parameters<CrystalSurface['setPrivatePluginData']>[0]> = [];
  const sharedPluginData: Array<Parameters<CrystalSurface['setSharedPluginData']>[0]> = [];
  const snapshots = new Map<string, CrystalSnapshot>();
  const richNodes = new Map<string, CrystalRichNode>();
  let selection: readonly string[] = [];
  let pageRootId: string | null = null;
  let n = 0;

  const findById = (id: string): RecordedNode | undefined => nodes.find((r) => r.id === id);

  const surface: CrystalSurface = {
    pluginId: 'plugin.test',
    setPrivatePluginData: async (input) => {
      privatePluginData.push(input);
      return { ok: true };
    },
    setSharedPluginData: async (input) => {
      sharedPluginData.push(input);
      return { ok: true };
    },
    createVariableSet: async ({ name }) => {
      const id = `set-${++n}`;
      variableSets.push({ id, name });
      return { ok: true, data: { setId: id } };
    },
    createVariable: async (input) => {
      const id = `variable-${++n}`;
      variables.push({ id, ...input });
      return { ok: true, data: { variableId: id } };
    },
    insertNode: async (input) => {
      const id = `glz-${++n}`;
      nodes.push({
        id,
        type: input.node.type,
        name: input.node.name,
        components: input.node.components ?? {},
        parentId: input.parentId,
      });
      return { ok: true, data: { nodeId: id } };
    },
    moveNode: async (input) => {
      moveNodeCalls.push(input);
      const node = findById(input.nodeId);
      if (node) node.parentId = input.newParentId;
      return { ok: true };
    },
    updateNode: async (input) => {
      updateNodeCalls.push(input);
      const node = findById(input.nodeId);
      if (node && input.patch.name !== undefined) node.name = input.patch.name;
      return { ok: true };
    },
    groupNodes: async (input) => {
      const id = `glz-${++n}`;
      nodes.push({ id, type: 'group', components: {}, parentId: input.parentId });
      return { ok: true, data: { nodeId: id } };
    },
    ungroupNodes: async ({ nodeIds }) => {
      for (const id of nodeIds) {
        const index = nodes.findIndex((node) => node.id === id);
        if (index >= 0) nodes.splice(index, 1);
      }
      return { ok: true, data: { childIds: [] } };
    },
    updateComponent: async ({ nodeId, key, patch }) => {
      updateComponentCalls.push({ nodeId, key, patch });
      const rec = findById(nodeId);
      if (rec) {
        const bucket = (rec.components[key] as Record<string, unknown> | undefined) ?? {};
        Object.assign(bucket, patch);
        rec.components[key] = bucket;
      }
      return { ok: true };
    },
    replaceCollectionItems: async (input) => {
      replaceCollectionItemsCalls.push(input);
      const node = findById(input.nodeId);
      if (node) node.components[input.collection] = [...input.items];
      return { ok: true };
    },
    setTextContent: async (input) => {
      setTextContentCalls.push(input);
      return { ok: true };
    },
    setInstanceProperty: async ({ nodeId, defId, value }) => {
      setInstancePropertyCalls.push({ nodeId, defId, value });
      // Mirror the real op onto a `componentProperties.values` bag on the record so
      // a test can also read the resulting state (not just the call log).
      const rec = findById(nodeId);
      if (rec) {
        const props = (rec.components.componentProperties as { values?: Record<string, unknown> } | undefined) ?? {};
        const values = props.values ?? {};
        values[defId] = value;
        rec.components.componentProperties = { ...props, values };
      }
      return { ok: true };
    },
    createComponentSet: async ({ nodeIds }) => {
      createComponentSetCalls.push([...nodeIds]);
      const setId = `set-${++minted}`;
      // Mirrors crystal: the set is a real node the variants move into.
      nodes.push({ id: setId, type: 'componentSet', parentId: null, components: {} });
      for (const id of nodeIds) {
        const variant = findById(id);
        if (variant) variant.parentId = setId;
      }
      return { ok: true, data: { setId, variantIds: [...nodeIds] } };
    },
    createInstance: async (input) => {
      createInstanceCalls.push(input);
      const instanceId = `instance-${++minted}`;
      nodes.push({
        id: instanceId,
        type: 'instance',
        parentId: null,
        components: { transform: { ...input.position }, instance: { ...input } },
      });
      return { ok: true, data: { instanceId } };
    },
    removeNode: async ({ nodeIds }) => {
      removeNodeCalls.push([...nodeIds]);
      for (const id of nodeIds) {
        const i = nodes.findIndex((r) => r.id === id);
        if (i >= 0) nodes.splice(i, 1);
      }
      return { ok: true };
    },
    getNodeSnapshot: (id) => snapshots.get(id) ?? null,
    getSelection: () => selection,
    getNodeRich: async (id) => richNodes.get(id) ?? null,
    findAll: async () => [...richNodes.values()],
    getSelectionRich: async () =>
      selection.flatMap((id) => {
        const r = richNodes.get(id);
        return r ? [r] : [];
      }),
    getPageRoot: async () => (pageRootId === null ? null : (richNodes.get(pageRootId) ?? null)),
  };

  return {
    surface,
    nodes,
    updateComponentCalls,
    setInstancePropertyCalls,
    createComponentSetCalls,
    createInstanceCalls,
    removeNodeCalls,
    moveNodeCalls,
    updateNodeCalls,
    replaceCollectionItemsCalls,
    setTextContentCalls,
    variableSets,
    variables,
    privatePluginData,
    sharedPluginData,
    seed: ({ id, ...snap }) => {
      snapshots.set(id, snap);
    },
    setSelection: (ids) => {
      selection = ids;
    },
    seedRich: (node) => {
      richNodes.set(node.id, node);
    },
    setPageRoot: (id) => {
      pageRootId = id;
    },
  };
}
