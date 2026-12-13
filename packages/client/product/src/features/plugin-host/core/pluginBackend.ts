import type {
  WorkspaceSurface,
  WorkspaceActions,
} from '@repo/workspace/surface';
import { AtomicError, type WorkspaceDoc } from '@repo/workspace';
import type {
  BaseNode,
  CornerRadius,
  InvalidNodeGeometryError,
  NodeComponents,
} from '@repo/engine/nodes';
import { hasComponent, parseNodeTransformGeometry } from '@repo/engine/nodes';
import { createTokenId } from '@repo/engine/tokens';
import {
  cloneCanonicalJson,
  createCacheScope,
  generateId,
  isUniformValue,
  perCornerValue,
  uniformValue,
} from '@repo/shared';
import {
  createColorStop,
  strokeScalarWidth,
  validateProgramUsage,
  type Effect,
  type Fill,
  type Paint,
  type Stroke,
} from '@repo/paint';
import type {
  InsertNodeInput,
  UpdateComponentInput,
  SetInstancePropertyInput,
} from '@repo/workspace/operations';
import {
  nodeId,
  type DegradeWarning,
  type NodeId,
  type NodeSnapshot,
  type Operation,
} from '@crystal/universal-plugin';
import {
  createCrystalBackend,
  type CrystalSurface,
  type CrystalRichNode,
  type CrystalCornerRadius,
  type CrystalFill,
  type CrystalPaint,
  type CrystalStroke,
  crystalRichNodeToNeutral,
} from '@crystal/universal-plugin/crystal';
import {
  unimplementedRuntimePorts,
  createNotify,
  createViewport,
  createImage,
  createClientStorage,
  createFonts,
  createExport,
  type SessionBackend,
} from '@crystal/universal-plugin/session';
import { getPluginBridge } from './bridge';
import {
  instancePluginProperties,
  snapshotPageId,
} from './instancePluginProperties';
import { createUiHost } from './uiHost';
import { createNotifyPort } from './ports/notifyPort';
import { createViewportPort } from './ports/viewportPort';
import { createImagePort } from './ports/imagePort';
import { createClientStoragePort } from './ports/clientStoragePort';
import { createFontsPort } from './ports/fontsPort';
import { createExportPort } from './ports/exportPort';

/**
 * The product host binding for the plugin runtime: a `SessionBackend` built
 * from a `WorkspaceSurface`. This is the ONE place `@repo/workspace` types
 * legitimately meet the neutral `@crystal/universal-plugin`: every other layer stays neutral.
 *
 * The op-flush is NOT hand-written: the SDK's crystal adapter already interprets the
 * neutral operation stream into the workspace's canonical node, hierarchy,
 * component, collection, and text commands.
 * We reuse it by building a structural `CrystalSurface` whose WRITE methods route to
 * the `WorkspaceActions` handed in by `surface.transact(label, …)`, so one
 * `commit(label, ops)` becomes exactly one labeled undo entry. Reads come off
 * `surface.reads`; events off `surface.events`; the R5 ports are never-silent
 * `Unimplemented` stubs until R4 (ui) and R5 (the rest) wire real adapters.
 */

// ── BaseNode → CrystalRichNode (the R1 read direction, at the host boundary) ──

type CrystalScalar =
  ReturnType<NonNullable<CrystalSurface['getNodeSnapshot']>> extends infer T
    ? T extends null
      ? never
      : NonNullable<T>
    : never;

function baseNodeToScalar(node: BaseNode): NonNullable<CrystalScalar> {
  const t = node.components.transform;
  const a = node.components.appearance;
  return {
    type: node.type,
    x: t.x,
    y: t.y,
    width: t.width,
    height: t.height,
    rotation: t.rotation,
    name: node.name,
    opacity: a.opacity,
    visible: a.visible,
    locked: a.locked,
  };
}

function toCrystalCorner(node: BaseNode): CrystalCornerRadius | undefined {
  if (!hasComponent(node, 'cornerRadius')) return undefined;
  const c = node.components.cornerRadius.cornerRadius;
  if (isUniformValue(c)) return { radius: c.value };
  return { ...c.values };
}

function toCrystalPaint(paint: Paint): CrystalPaint {
  if (paint.type === 'solid')
    return { type: 'solid', color: { ...paint.color } };
  if (paint.type === 'image') {
    return {
      type: 'image',
      imageHash: paint.imageHash,
      scaleMode: paint.scaleMode,
      ...(paint.adjustments ? { adjustments: { ...paint.adjustments } } : {}),
      ...(paint.cropTransform
        ? { cropTransform: [...paint.cropTransform] }
        : {}),
      ...(paint.tileScale === undefined ? {} : { tileScale: paint.tileScale }),
    };
  }
  if (paint.type === 'program') {
    return {
      type: 'program',
      programId: paint.programId,
      inputs: cloneCanonicalJson(paint.inputs),
    };
  }
  const stops = paint.stops.map(({ position, color }) => ({
    position,
    color: { ...color },
  }));
  const transform = paint.transform
    ? { transform: [...paint.transform] as typeof paint.transform }
    : {};
  switch (paint.type) {
    case 'linear-gradient':
      return { type: paint.type, angle: paint.angle, stops, ...transform };
    case 'radial-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        radius: { ...paint.radius },
        stops,
        ...transform,
      };
    case 'angular-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        angle: paint.angle,
        stops,
        ...transform,
      };
    case 'diamond-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        radius: { ...paint.radius },
        stops,
        ...transform,
      };
  }
}

function fromCrystalPaint(paint: CrystalPaint): Paint {
  if (paint.type === 'solid')
    return { type: 'solid', color: { ...paint.color } };
  if (paint.type === 'image') {
    return {
      type: 'image',
      imageHash: paint.imageHash,
      scaleMode: paint.scaleMode,
      ...(paint.adjustments ? { adjustments: { ...paint.adjustments } } : {}),
      ...(paint.cropTransform
        ? { cropTransform: [...paint.cropTransform] }
        : {}),
      ...(paint.tileScale === undefined ? {} : { tileScale: paint.tileScale }),
    };
  }
  if (paint.type === 'program') {
    return {
      type: 'program',
      programId: paint.programId,
      inputs: cloneCanonicalJson(paint.inputs),
    };
  }
  const stops = paint.stops.map((stop) =>
    createColorStop({
      position: stop.position,
      color: { ...stop.color },
    }),
  );
  const transform = paint.transform
    ? { transform: [...paint.transform] as typeof paint.transform }
    : {};
  switch (paint.type) {
    case 'linear-gradient':
      return { type: paint.type, angle: paint.angle, stops, ...transform };
    case 'radial-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        radius: { ...paint.radius },
        stops,
        ...transform,
      };
    case 'angular-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        angle: paint.angle,
        stops,
        ...transform,
      };
    case 'diamond-gradient':
      return {
        type: paint.type,
        center: { ...paint.center },
        radius: { ...paint.radius },
        stops,
        ...transform,
      };
  }
}

function toCrystalFill(fill: Fill): CrystalFill {
  return { ...fill, paint: toCrystalPaint(fill.paint) };
}

function toCrystalStroke(stroke: Stroke): CrystalStroke {
  // CrystalStroke carries a scalar `width` (the plugin SDK is uniform-only); a
  // per-side weight reduces to its effective scalar (max side).
  const { weight, ...rest } = stroke;
  return {
    ...rest,
    paint: toCrystalPaint(stroke.paint),
    width: strokeScalarWidth(weight),
  };
}

function fromCrystalFill(fill: CrystalFill): Fill {
  return { ...fill, paint: fromCrystalPaint(fill.paint) };
}

function fromCrystalStroke(stroke: CrystalStroke): Stroke {
  const { width, ...rest } = stroke;
  return {
    ...rest,
    paint: fromCrystalPaint(stroke.paint),
    weight: uniformValue(width),
  };
}

function fromCrystalCorner(cornerRadius: CrystalCornerRadius): CornerRadius {
  if ('radius' in cornerRadius) return uniformValue(cornerRadius.radius);
  return perCornerValue({ ...cornerRadius });
}

function fromCrystalNodeComponents(
  components: Record<string, unknown> | undefined,
): Partial<NodeComponents> | undefined {
  if (!components) return undefined;
  const result = { ...components } as Record<string, unknown>;
  if (Array.isArray(result.fills)) {
    result.fills = {
      fills: (result.fills as CrystalFill[]).map(fromCrystalFill),
    };
  }
  if (Array.isArray(result.strokes)) {
    result.strokes = {
      strokes: (result.strokes as CrystalStroke[]).map(fromCrystalStroke),
    };
  }
  if (Array.isArray(result.effects))
    result.effects = { effects: result.effects };
  if (result.cornerRadius) {
    result.cornerRadius = {
      cornerRadius: fromCrystalCorner(
        result.cornerRadius as CrystalCornerRadius,
      ),
    };
  }
  return result as Partial<NodeComponents>;
}

// ── Program items at the write boundary ──────────────────────────────────────

type CollectionName = 'fills' | 'strokes' | 'effects';

/** A program usage the plugin write path refuses, as the backend's typed result error. */
interface InvalidProgramUsageError {
  code: 'invalid-program-usage';
  message: string;
}

/** The program usage an item of `collection` carries (its paint, or the effect itself). */
function programUsageOf(collection: CollectionName, item: unknown): unknown {
  if (item === null || typeof item !== 'object') return undefined;
  const usage =
    collection === 'effects' ? item : (item as { paint?: unknown }).paint;
  return usage !== null &&
    typeof usage === 'object' &&
    (usage as { type?: unknown }).type === 'program'
    ? usage
    : undefined;
}

/**
 * Runs `@repo/paint`'s one usage validator over every program item a write carries,
 * the check `.crystal` parsing and the native snapshot validator run, and answers the
 * first refusal, or `null`.
 */
function programUsageRefusal(
  collection: CollectionName,
  items: unknown,
): InvalidProgramUsageError | null {
  if (!Array.isArray(items)) return null;
  for (const [index, item] of items.entries()) {
    const usage = programUsageOf(collection, item);
    if (usage === undefined) continue;
    const result =
      collection === 'effects'
        ? validateProgramUsage(usage, 'effect')
        : validateProgramUsage(usage, 'paint');
    if (!result.ok) {
      return {
        code: 'invalid-program-usage',
        message: `${collection}[${index}]: ${result.errors[0]}`,
      };
    }
  }
  return null;
}

/**
 * A plugin never sees program items (the read boundary omits them), so a collection it
 * writes back is the collection WITHOUT them. Replacing the stored collection with it
 * would delete every program item it was never shown. Each stored program item the write
 * does not carry itself (by `referenceId`) is put back at its original index, the
 * plugin's items filling the other positions in order; an index past the end appends.
 */
function keepProgramItems<T>(
  collection: CollectionName,
  stored: readonly T[],
  incoming: readonly T[],
): T[] {
  const carried = new Set(
    incoming.flatMap((item) => {
      const id = (item as { referenceId?: unknown }).referenceId;
      return typeof id === 'string' ? [id] : [];
    }),
  );
  const result = [...incoming];
  stored.forEach((item, index) => {
    if (programUsageOf(collection, item) === undefined) return;
    const id = (item as { referenceId?: unknown }).referenceId;
    if (typeof id === 'string' && carried.has(id)) return;
    result.splice(Math.min(index, result.length), 0, item);
  });
  return result;
}

function storedCollection(
  node: BaseNode | null,
  collection: CollectionName,
): readonly (Fill | Stroke | Effect)[] {
  if (!node) return [];
  if (collection === 'fills') return node.components.fills?.fills ?? [];
  if (collection === 'strokes') return node.components.strokes?.strokes ?? [];
  return node.components.effects?.effects ?? [];
}

type NormalizeCrystalInsertNodeResult =
  | { ok: true; value: InsertNodeInput }
  | { ok: false; error: InvalidNodeGeometryError | InvalidProgramUsageError };

export function normalizeCrystalInsertNode(
  input: Parameters<CrystalSurface['insertNode']>[0],
): NormalizeCrystalInsertNodeResult {
  const geometry = parseNodeTransformGeometry(input, 'complete');
  if (!geometry.ok) return { ok: false, error: geometry.error };
  const node = geometry.value.node;
  const overrides = geometry.value.componentOverrides as
    Record<string, unknown> | undefined;
  for (const collection of ['fills', 'strokes', 'effects'] as const) {
    const refusal = programUsageRefusal(collection, overrides?.[collection]);
    if (refusal) return { ok: false, error: refusal };
  }
  const componentOverrides =
    fromCrystalNodeComponents(geometry.value.componentOverrides) ?? {};
  return {
    ok: true,
    value: {
      parentId: input.parentId,
      node: {
        type: node.type,
        ...(node.name === undefined ? {} : { name: node.name }),
        components: {
          ...componentOverrides,
          transform: geometry.value.transform,
        },
      },
      ...(input.index === undefined ? {} : { index: input.index }),
    },
  };
}

export function baseNodeToCrystalRich(
  node: BaseNode,
  childrenIds: readonly string[],
): CrystalRichNode {
  const scalar = baseNodeToScalar(node);
  return {
    id: node.id,
    ...scalar,
    // Internal interaction identities never cross the plugin contract.
    fills: hasComponent(node, 'fills')
      ? node.components.fills.fills.map(toCrystalFill)
      : [],
    strokes: hasComponent(node, 'strokes')
      ? node.components.strokes.strokes.map(toCrystalStroke)
      : [],
    cornerRadius: toCrystalCorner(node),
    effects: hasComponent(node, 'effects')
      ? node.components.effects.effects
      : [],
    blendMode: node.components.appearance.blendMode,
    parentId: node.parentId,
    childrenIds: [...childrenIds],
  };
}

/**
 * Build the structural `CrystalSurface` over the workspace surface. Writes route to
 * the CURRENT transact's `WorkspaceActions` (set by `commit`); async rich reads
 * come off `surface.reads` (and populate a scalar cache the sync `getNodeSnapshot`,
 * used only by the commit's external-ref pre-hydration, serves).
 */
function createCrystalSurface(
  surface: WorkspaceSurface,
  getActions: () => WorkspaceActions,
  pluginId?: string,
  doc?: WorkspaceDoc,
  signal?: AbortSignal,
): {
  crystalSurface: CrystalSurface;
  readActionSnapshot: NonNullable<SessionBackend['readActionSnapshot']>;
} {
  // One plugin-session cache: each rich read replaces its complete scene
  // snapshot, and the session abort invalidates pending reads and releases it.
  // Cardinality is bounded by the nodes in that one snapshot.
  const cacheScope = createCacheScope();
  const snapCache = cacheScope.map<string, NonNullable<CrystalScalar>>();
  const lastSelection = cacheScope.slot<readonly string[]>(Object.freeze([]));

  if (signal?.aborted) cacheScope.dispose();
  else
    signal?.addEventListener('abort', () => cacheScope.dispose(), {
      once: true,
    });

  /** Materialize one workspace snapshot and replace (not merge) the scalar cache. */
  function treeFromSnapshot(
    snap: Awaited<ReturnType<typeof surface.reads.snapshot>>,
    cacheCurrentSnapshot: boolean,
  ): Map<string, CrystalRichNode> {
    if (cacheCurrentSnapshot) snapCache.clear();
    const childrenOf = new Map<string, string[]>();
    for (const [id, node] of snap.nodes) {
      const parent =
        node.parentId === null ? '__root__' : String(node.parentId);
      let arr = childrenOf.get(parent);
      if (!arr) childrenOf.set(parent, (arr = []));
      arr.push(String(id));
    }
    const out = new Map<string, CrystalRichNode>();
    const pageId = doc ? snapshotPageId(doc, snap.nodes) : undefined;
    for (const [id, node] of snap.nodes) {
      out.set(String(id), {
        ...baseNodeToCrystalRich(node, childrenOf.get(String(id)) ?? []),
        ...(doc && pageId !== undefined
          ? instancePluginProperties(doc, pageId, node)
          : {}),
      });
      if (cacheCurrentSnapshot)
        snapCache.set(String(id), baseNodeToScalar(node));
    }
    return out;
  }

  /** One snapshot read → the whole page as CrystalRichNodes. */
  async function loadTree(): Promise<Map<string, CrystalRichNode>> {
    const generation = cacheScope.capture();
    const snapshot = await surface.reads.snapshot();
    return treeFromSnapshot(snapshot, cacheScope.isCurrent(generation));
  }

  const crystalSurface: CrystalSurface = {
    ...(pluginId ? { pluginId } : {}),
    // WRITES → the current transact's WorkspaceActions (OperationResult ⊇ CrystalOpResult).
    setPrivatePluginData: async ({ targetId, key, value }) => {
      if (!doc || !pluginId) {
        return {
          ok: false,
          error: {
            code: 'plugin-identity-unavailable',
            message:
              'Private plugin data requires a mounted document and installed plugin identity',
          },
        };
      }
      const result = doc.pluginData.writePrivate({
        targetId,
        pluginId,
        key,
        value,
      });
      return result.ok
        ? { ok: true }
        : {
            ok: false,
            error: {
              code: result.error.kind,
              message: `Plugin data rejected: ${result.error.kind}`,
            },
          };
    },
    setSharedPluginData: async ({ targetId, namespace, key, value }) => {
      if (!doc)
        return {
          ok: false,
          error: {
            code: 'document-unavailable',
            message: 'Shared plugin data requires a mounted document',
          },
        };
      const result = doc.pluginData.writeShared({
        targetId,
        namespace,
        key,
        value,
      });
      return result.ok
        ? { ok: true }
        : {
            ok: false,
            error: {
              code: result.error.kind,
              message: `Plugin data rejected: ${result.error.kind}`,
            },
          };
    },
    createVariableSet: async ({ name }) => {
      const setId = generateId();
      const result = await getActions().createTokenSet({
        set: { id: setId, name, tokens: {} },
      });
      return result.ok
        ? { ok: true, data: { setId } }
        : { ok: false, error: result.error };
    },
    createVariable: async ({ setId, name, value }) => {
      const tokenId = createTokenId();
      const result = await getActions().setToken({
        setId,
        tokenId,
        path: name,
        token: {
          name,
          type: value.type,
          value: { type: value.type, source: String(value.value) },
        },
      });
      return result.ok
        ? // `variableId` is the SDK's response field, not ours: the
          // `createVariable` contract is the universal plugin API's.
          { ok: true, data: { variableId: String(tokenId) } }
        : { ok: false, error: result.error };
    },
    insertNode: (input) => {
      const normalized = normalizeCrystalInsertNode(input);
      if (!normalized.ok) return Promise.resolve(normalized);
      return getActions().insertNode(normalized.value);
    },
    updateComponent: (input) =>
      getActions().updateComponent(
        input.key === 'cornerRadius'
          ? ({
              ...input,
              patch: {
                cornerRadius: fromCrystalCorner(
                  input.patch as CrystalCornerRadius,
                ),
              },
            } as UpdateComponentInput)
          : (input as UpdateComponentInput),
      ),
    moveNode: (input) => getActions().moveNode(input),
    updateNode: (input) => getActions().updateNode(input),
    groupNodes: async (input) => {
      const grouped = await getActions().wrapInContainer({
        nodeIds: input.nodeIds,
        type: 'group',
      });
      const containerId = grouped.data?.containerId;
      if (!grouped.ok || containerId === undefined) {
        return {
          ok: false,
          error: grouped.error ?? {
            code: 'group-failed',
            message: 'Group returned no id',
          },
        };
      }
      const moved = await getActions().moveNode({
        nodeId: containerId,
        newParentId: input.parentId,
        ...(input.index === undefined ? {} : { index: input.index }),
      });
      if (!moved.ok) return { ok: false, error: moved.error };
      return { ok: true, data: { nodeId: String(containerId) } };
    },
    ungroupNodes: async (input) => {
      const result = await getActions().unwrapContainer({
        nodeIds: input.nodeIds,
      });
      return result.ok
        ? {
            ok: true,
            data: { childIds: result.data?.childIds.map(String) ?? [] },
          }
        : result;
    },
    replaceCollectionItems: async (input) => {
      const refusal = programUsageRefusal(input.collection, input.items);
      if (refusal) return { ok: false, error: refusal };
      const stored = storedCollection(
        await surface.reads.getNode(input.nodeId),
        input.collection,
      );
      if (input.collection === 'fills') {
        return getActions().replaceCollectionItems({
          ...input,
          items: keepProgramItems(
            'fills',
            stored as readonly Fill[],
            input.items.map(fromCrystalFill),
          ),
        });
      }
      if (input.collection === 'strokes') {
        return getActions().replaceCollectionItems({
          ...input,
          items: keepProgramItems(
            'strokes',
            stored as readonly Stroke[],
            input.items.map(fromCrystalStroke),
          ),
        });
      }
      return getActions().replaceCollectionItems({
        ...input,
        items: keepProgramItems(
          'effects',
          stored as readonly Effect[],
          input.items as readonly Effect[],
        ),
      });
    },
    setTextContent: (input) => getActions().setTextContent(input),
    setInstanceProperty: (input) =>
      getActions().setInstanceProperty({
        instanceId: input.nodeId,
        defId: input.defId,
        value: input.value,
      } as SetInstancePropertyInput),
    // The CrystalSurface removeNode input `{ nodeIds: readonly string[] }` is
    // structurally identical to `RemoveNodeInput` (engine `NodeId` = string): no cast.
    removeNode: (input) => getActions().removeNode(input),

    // SYNC reads: used only by the commit's external-ref pre-hydration; the rich
    // reads below warm the cache (they run in `loadActionReads` before commit).
    getNodeSnapshot: (id) => snapCache.get(id) ?? null,
    getSelection: () => [...lastSelection.current],

    // ASYNC rich reads → surface.reads.
    getNodeRich: async (id) => (await loadTree()).get(id) ?? null,
    findAll: async () => [...(await loadTree()).values()],
    getSelectionRich: async () => {
      const generation = cacheScope.capture();
      const [snapshot, ids] = await Promise.all([
        surface.reads.snapshot(),
        surface.reads.getSelection(),
      ]);
      const current = cacheScope.isCurrent(generation);
      const tree = treeFromSnapshot(snapshot, current);
      const selection = ids.map(String);
      if (current) lastSelection.current = selection;
      return selection.flatMap((id) => (tree.has(id) ? [tree.get(id)!] : []));
    },
    // crystal pages have MANY root nodes, not one root node. There is no single
    // page-root shape to return (figma's page isn't a scene node either).
    getPageRoot: async () => null,
  };

  const readActionSnapshot: NonNullable<
    SessionBackend['readActionSnapshot']
  > = async () => {
    const generation = cacheScope.capture();
    const [snapshot, selected] = await Promise.all([
      surface.reads.snapshot(),
      surface.reads.getSelection(),
    ]);
    const tree = treeFromSnapshot(snapshot, cacheScope.isCurrent(generation));
    const all = [...tree.values()].map((node) =>
      crystalRichNodeToNeutral(node),
    );
    const byId = new Map(all.map((node) => [String(node.id), node]));
    const selectionIds = selected.map((id) => nodeId(String(id)));
    const selection = selectionIds.flatMap((id) => {
      const node = byId.get(String(id));
      return node ? [node] : [];
    });
    return { selectionIds, all, selection, root: null };
  };

  return { crystalSurface, readActionSnapshot };
}

/** Host inputs the R5 side-channel ports need beyond the read/write surface. */
export interface PluginBackendOptions {
  /**
   * The running plugin's id: scopes its private `clientStorage` IndexedDB so two
   * plugins never see each other's keys. ABSENT → clientStorage stays the
   * never-silent `Unimplemented` stub (no plugin identity, no scoped storage).
   */
  pluginId?: string;
  /**
   * The mounted `WorkspaceDoc`: backs `figma.createImage` / `getImageByHash`
   * against the doc's content-addressed image registry. ABSENT → the image port
   * stays the never-silent stub.
   */
  doc?: WorkspaceDoc;
  /**
   * The session's abort signal (the panel aborts it on close/replace/unmount).
   * Threaded to the UI host so its bridge subscriptions are dropped on teardown:
   * `session.close()` does not call `PluginUI.close()`, so this is the reliable
   * cleanup hook that stops the shared bridge from leaking a dead session's handler.
   */
  signal?: AbortSignal;
}

/**
 * Build a {@link SessionBackend} from a {@link WorkspaceSurface}. The R3 host entry
 * point: `openPlugin` composes it into `openPluginSession`. R5 wires the five
 * side-channel ports (notify / viewport / image / clientStorage / fonts) over the
 * host's existing infra, replacing R3's never-silent stubs.
 */
export function createPluginBackend(
  surface: WorkspaceSurface,
  { pluginId, doc, signal }: PluginBackendOptions = {},
): SessionBackend {
  let currentActions: WorkspaceActions | null = null;
  const requireActions = (): WorkspaceActions => {
    if (!currentActions)
      throw new Error(
        'pluginBackend: no active transact (a write ran outside commit)',
      );
    return currentActions;
  };

  const { crystalSurface, readActionSnapshot } = createCrystalSurface(
    surface,
    requireActions,
    pluginId,
    doc,
    signal,
  );
  const crystalBackend = createCrystalBackend(crystalSurface);
  const stubs = unimplementedRuntimePorts('crystal');

  const commit = async (
    label: string,
    ops: Operation[],
    actionSignal?: AbortSignal,
  ): Promise<DegradeWarning[]> => {
    actionSignal?.throwIfAborted();
    let warnings: DegradeWarning[] = [];
    try {
      await surface.transact(label, async (actions) => {
        // These checks deliberately live INSIDE the atomic callback. If the signal
        // aborts while crystal's async flush is in flight, the final check throws
        // before the callback returns and WorkspaceDoc rolls the mutation back.
        actionSignal?.throwIfAborted();
        currentActions = actions;
        try {
          warnings = await crystalBackend.commit(label, ops);
          actionSignal?.throwIfAborted();
        } finally {
          currentActions = null;
        }
      });
    } catch (error) {
      // Workspace atomicity wraps callback failures. Preserve the session API's
      // AbortError contract only after the host confirms it actually rolled back.
      if (
        actionSignal?.aborted &&
        error instanceof AtomicError &&
        error.rolledBack &&
        error.cause === actionSignal.reason
      )
        throw actionSignal.reason;
      throw error;
    }
    return warnings;
  };

  return {
    // Reads: rich reads come off the crystal backend (which reads crystalSurface →
    // surface.reads); selection + hydrate read surface.reads DIRECTLY (crystal's
    // getSelection / getNodeSnapshot are SYNC, but WorkspaceReads is async).
    selection: async () =>
      (await surface.reads.getSelection()).map((id) => nodeId(String(id))),
    hydrate: async (ids) => {
      const out = new Map<NodeId, NodeSnapshot>();
      for (const id of ids) {
        // The SDK's branded `NodeId` (`string & …`) is a subtype of the engine's
        // `NodeId` (= plain string) that `reads.getNode` expects: no cast needed.
        const node = await surface.reads.getNode(id);
        if (!node) continue;
        const s = baseNodeToScalar(node);
        // The neutral NodeSnapshot uses `kind`; the crystal scalar uses `type`.
        out.set(id, {
          id,
          kind: node.type,
          x: s.x,
          y: s.y,
          width: s.width,
          height: s.height,
          rotation: s.rotation,
          name: s.name,
          opacity: s.opacity,
          visible: s.visible,
          locked: s.locked,
        });
      }
      return out;
    },
    getNodeRich: crystalBackend.getNodeRich!,
    findAll: crystalBackend.findAll!,
    getSelectionRich: crystalBackend.getSelectionRich!,
    getPageRoot: crystalBackend.getPageRoot!,
    readActionSnapshot,
    newId: () => crystalBackend.newId(),

    // Commit: reuse the crystal adapter's op-flush, wrapped in ONE labeled transact.
    // Forwards the crystal commit's degrade warnings so they reach the session's
    // `onDegrade` sink (never-silent lossy-but-continue conversions).
    commit: (label, ops) => commit(label, ops),
    commitAction: (label, ops, actionSignal) =>
      commit(label, ops, actionSignal),

    // Events: the workspace streams (structurally a WorkspaceEventsLike).
    events: surface.events,

    // Base: never-silent stubs. Every real port below overrides its stub; a
    // channel whose host dep is absent (image without a doc, clientStorage
    // without a pluginId) KEEPS its stub, so the access still throws at the site.
    ...stubs,

    // R4: the real UI host; a plugin's `figma.showUI` / `postMessage` reach the
    // sandboxed iframe panel over the shared app-wide bridge. The session signal
    // drops this session's bridge subscriptions on teardown (no cross-run leak).
    ui: createUiHost(getPluginBridge(), signal),

    // R5 side-channels. notify / viewport / fonts need no per-session identity;
    // image needs the doc's registry; clientStorage needs the pluginId to scope
    // its private IndexedDB.
    notify: createNotify(createNotifyPort()),
    viewport: createViewport(createViewportPort(surface)),
    fonts: createFonts(createFontsPort(surface)),
    image: doc ? createImage(createImagePort(doc)) : stubs.image,
    storage: pluginId
      ? createClientStorage(createClientStoragePort(pluginId))
      : stubs.storage,
    export: doc
      ? createExport(createExportPort(doc, { signal }))
      : stubs.export,
  };
}
