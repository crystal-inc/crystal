import {
  cloneNode,
  cloneTextDocFragment,
  normalizeTransformForWrite,
  textFragmentToPmJson,
  type BaseNode,
  type NodeComponents,
} from '@repo/engine/nodes';
import {
  asPureReference,
  preparePropertySource,
  resolvePropertySourceNode,
  replaceReference,
  resolveAndWriteSource,
  type TokenPreviewSelection,
  type TokenResolutionSnapshot,
} from '@repo/engine/tokens';
import {
  mintCollectionItemId,
  nodeTextBody,
  resolveSceneTarget,
  textBodyAccess,
  type CollectionItem,
  type CollectionKey,
  type LocalSceneComponentPatch,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { compositeSourceKey } from './compositeSourceKey';
import type { WorkspaceDoc } from '../../design-document/WorkspaceDoc';
import type {
  ConsumerAddress,
  ValueSourceConsumer,
} from '../../indexes/ValueSourceIndex';
import { applyEditIntentsToGraph } from '../applyEditIntents';
import {
  PAINT_COLLECTIONS,
  paintContent,
  paintItems,
  rewritesOnlyPaint,
} from './paintContent';
import { remapPropertySourceNodeReferences } from './remapPropertySourceNodeReferences';
import {
  createNodeAwareResolutionReader,
  toPropertySourceTokenSnapshot,
} from './effectiveTokenSnapshot';
import {
  propertySourceTargetForConsumer,
  type ValueSourcePropagationOptions,
} from './propagateValueSources';

class ValueSourcePreviewLimitExceeded extends Error {}

export interface ValueSourcePreviewOptions extends Omit<
  ValueSourcePropagationOptions,
  'previewSelection' | 'excludePreviewOwner'
> {
  readonly previewSelection: TokenPreviewSelection;
  readonly referenceRemap?: {
    readonly oldPath: string;
    readonly newPath: string;
  };
}

/**
 * The paint content of the layers planned so far. Owner: whoever plans the
 * steps of one edit and passes the same map for each. A layer's snapshot is
 * immutable, so its content never changes and leaves with it.
 */
export type PaintContents = WeakMap<BaseNode, string>;

/** What planning one layer's paints came to, for the layers like it. */
interface PaintPlan {
  /** The paints it writes, or `null` when they stay as they are. */
  readonly patch: LocalSceneComponentPatch | null;
  /** Whether its bindings resolved; all of them did, or none. */
  readonly resolved: boolean;
}

/**
 * A call-local, copy-on-write page plan. Reads canonical graphs and exact
 * consumer occurrences; writes never receive a Workspace mutation capability.
 * null rejects the whole pose at the document fanout bound.
 *
 * A token colours many layers alike, so layers whose paints resolve from the
 * same content are planned once and share the outcome.
 */
export function planValueSourcePreviews(
  doc: WorkspaceDoc,
  affectedPaths: readonly string[],
  options: ValueSourcePreviewOptions,
  paintContents: PaintContents = new WeakMap(),
): ReadonlyMap<string, ReadonlyMap<string, LocalSceneComponentPatch>> | null {
  const pages = new Map<string, Set<ValueSourceConsumer>>();
  let count = 0;
  for (const path of affectedPaths) {
    for (const consumer of doc.valueSourceIndex.getSourcedConsumersForToken(
      path,
    )) {
      const { pageId } = consumer.address;
      if (!doc.getPage(pageId)) continue;
      let consumers = pages.get(pageId);
      if (!consumers) {
        if (pages.size === 64) return null;
        consumers = new Set();
        pages.set(pageId, consumers);
      }
      if (!consumers.has(consumer) && ++count > 4096) return null;
      consumers.add(consumer);
    }
  }
  const snapshotFor = createNodeAwareResolutionReader(
    doc,
    options.previewSelection,
  );
  const result = new Map<
    string,
    ReadonlyMap<string, LocalSceneComponentPatch>
  >();
  let entries = 0;
  for (const [pageId, consumers] of pages) {
    const canonical = doc.getPage(pageId)!.sceneGraph;
    const { graph, patches, patchOf, applyPatch } =
      createValueSourcePreviewGraph(canonical, 4096 - entries);
    const composites = new Set<string>();
    const resolved: ConsumerAddress[] = [];
    const paintPlans = new Map<
      TokenResolutionSnapshot,
      Map<string, PaintPlan | null>
    >();
    const planConsumer = (consumer: ValueSourceConsumer): void => {
      const { address, source: original } = consumer;
      const source = options.referenceRemap
        ? {
            ...original,
            source: replaceReference(
              original.source,
              options.referenceRemap.oldPath,
              options.referenceRemap.newPath,
            ),
          }
        : original;
      const snapshot = snapshotFor(pageId, canonical, address.sceneTarget);
      const bindingTarget = propertySourceTargetForConsumer(
        address,
        source,
        snapshot,
      );
      try {
        if (bindingTarget) {
          if (bindingTarget.kind === 'composite') {
            const key = compositeSourceKey(
              address,
              source.source,
              bindingTarget,
            );
            if (composites.has(key)) return;
            composites.add(key);
          }
          const resolvedNode = resolveSceneTarget({
            pageId,
            graph,
            components: doc.componentIndex,
            target: address.sceneTarget,
          });
          if (!resolvedNode) return;
          const effectiveNode = resolvePropertySourceNode(
            { pageId, graph, components: doc.componentIndex },
            resolvedNode,
          );
          const currentNode = options.referenceRemap
            ? remapPropertySourceNodeReferences(
                effectiveNode,
                options.referenceRemap.oldPath,
                options.referenceRemap.newPath,
              )
            : effectiveNode;
          const prepared = preparePropertySource({
            sceneTarget: address.sceneTarget,
            bindingTarget,
            preserveOverrides: true,
            authoredSource: source.source,
            tokenSnapshot: toPropertySourceTokenSnapshot(snapshot),
            environment: { baseFontSize: doc.tokenStore.getBaseFontSize() },
            currentNode,
            ...(source.modifier === undefined
              ? {}
              : { modifier: source.modifier }),
          });
          if (!prepared.ok) return;
          applyEditIntentsToGraph(doc, graph, {
            pageId,
            intents: prepared.value.intents,
          });
          // Composite expansion may add layout/text-sensitive bindings.
          const expanded = prepared.value.intents.filter(
            (intent) => intent.kind === 'set-binding-source',
          );
          if (expanded.length) {
            for (const intent of expanded)
              resolved.push({
                pageId,
                sceneTarget: intent.target,
                bindingTarget: intent.binding,
              });
          } else resolved.push(address);
        } else {
          const pure = asPureReference(source.source);
          if (pure !== null && !snapshot.enabledPaths.has(pure)) return;
          if (address.sceneTarget.kind !== 'node') return;
          resolveAndWriteSource(
            graph,
            address.sceneTarget.nodeId,
            address.bindingTarget,
            source.source,
            snapshot.flatContext,
            doc.tokenStore.getBaseFontSize(),
            source.modifier,
            source.subField,
          );
          resolved.push(address);
        }
      } catch (error) {
        if (error instanceof ValueSourcePreviewLimitExceeded) throw error;
        // Invalid bindings retain their canonical materialization; siblings proceed.
      }
    };
    try {
      for (const layer of consumersByLayer(consumers)) {
        const node = options.referenceRemap
          ? undefined
          : layerWithOwnPaints(canonical, layer);
        if (!node) {
          layer.forEach(planConsumer);
          continue;
        }
        const snapshot = snapshotFor(
          pageId,
          canonical,
          layer[0]!.address.sceneTarget,
        );
        let content = paintContents.get(node);
        if (content === undefined) {
          content = paintContent(node);
          paintContents.set(node, content);
        }
        let plans = paintPlans.get(snapshot);
        if (!plans) paintPlans.set(snapshot, (plans = new Map()));
        const shared = plans.get(content);
        if (shared) {
          if (shared.patch)
            applyPatch(node, withOwnPaintIds(shared.patch, node));
          if (shared.resolved)
            for (const { address } of layer) resolved.push(address);
          continue;
        }
        const before = resolved.length;
        layer.forEach(planConsumer);
        if (shared !== undefined) continue;
        const patch = patchOf(node.id);
        const written = Object.keys(patch);
        const settled = resolved.length - before;
        plans.set(
          content,
          (settled === 0 || settled === layer.length) &&
            written.every((key) => key === 'fills' || key === 'strokes')
            ? {
                patch: written.length > 0 ? patch : null,
                resolved: settled > 0,
              }
            : null,
        );
      }
      if (resolved.length)
        options.onConsumersResolved?.(pageId, graph, resolved);
    } catch (error) {
      if (error instanceof ValueSourcePreviewLimitExceeded) return null;
      throw error;
    }
    const pagePatches = patches();
    entries += pagePatches.size;
    if (entries > 4096) return null;
    if (pagePatches.size) result.set(pageId, pagePatches);
  }
  return result;
}

/** The consumers of each layer or instance occurrence, in order. */
function consumersByLayer(
  consumers: Iterable<ValueSourceConsumer>,
): Iterable<readonly ValueSourceConsumer[]> {
  const layers = new Map<string | ValueSourceConsumer, ValueSourceConsumer[]>();
  for (const consumer of consumers) {
    const target = consumer.address.sceneTarget;
    const key = target.kind === 'node' ? target.nodeId : consumer;
    const layer = layers.get(key);
    if (layer) layer.push(consumer);
    else layers.set(key, [consumer]);
  }
  return layers.values();
}

/** The layer when re-resolving `consumers` rewrites its own paints only. */
function layerWithOwnPaints(
  graph: SceneGraphLike,
  consumers: readonly ValueSourceConsumer[],
): BaseNode | undefined {
  const target = consumers[0]!.address.sceneTarget;
  if (target.kind !== 'node' || !consumers.every(rewritesOnlyPaint))
    return undefined;
  const node = graph.getNode(target.nodeId);
  return node?.components.instance === undefined ? node : undefined;
}

/**
 * `patch`, planned for a layer like `node`, on the paints of `node`. A paint
 * stored without an id keeps the one its binding was given in the plan.
 */
function withOwnPaintIds(
  patch: LocalSceneComponentPatch,
  node: BaseNode,
): LocalSceneComponentPatch {
  const own: Record<string, unknown> = {};
  for (const collection of PAINT_COLLECTIONS) {
    const planned = patch[collection] as
      Record<string, readonly { readonly referenceId?: string }[]> | undefined;
    if (!planned) continue;
    const items = paintItems(node, collection)!;
    own[collection] = {
      [collection]: planned[collection]!.map((item, index) =>
        item.referenceId === undefined
          ? item
          : {
              ...item,
              referenceId: items[index]!.referenceId ?? item.referenceId,
            },
      ),
    };
  }
  return own as LocalSceneComponentPatch;
}

/** Canonical topology, detached changed nodes, and no route to durable writes. */
function createValueSourcePreviewGraph(
  canonical: SceneGraphLike,
  capacity: number,
) {
  const changed = new Map<string, BaseNode>();
  /** Ids whose changed node shares nothing with the canonical one. */
  const detached = new Set<string>();
  const applied = new Map<
    string,
    { readonly node: BaseNode; readonly patch: LocalSceneComponentPatch }
  >();
  const read = (id: string) => changed.get(id) ?? canonical.getNode(id);
  const set = (id: string, node: BaseNode) => {
    if (!changed.has(id) && changed.size >= capacity)
      throw new ValueSourcePreviewLimitExceeded();
    changed.set(id, node);
  };
  const write = (id: string, update: (node: BaseNode) => BaseNode) => {
    const node = read(id);
    if (!node) return;
    set(id, update(detached.has(id) ? node : cloneNode(node, 'variant')));
    detached.add(id);
  };
  /** Change a canonical node by what `patch` writes. */
  const applyPatch = (node: BaseNode, patch: LocalSceneComponentPatch) => {
    const components: Record<string, unknown> = { ...node.components };
    for (const [key, fields] of Object.entries(patch))
      components[key] = { ...(components[key] as object), ...fields };
    const next = {
      ...node,
      components: components as unknown as NodeComponents,
    };
    set(node.id, next);
    applied.set(node.id, { node: next, patch });
  };
  const patchOf = (id: string): LocalSceneComponentPatch => {
    const node = changed.get(id);
    const known = applied.get(id);
    if (node && known?.node === node) return known.patch;
    const before = canonical.getNode(id);
    return node && before
      ? valueSourceComponentDiff(before.components, node.components)
      : {};
  };
  const items = <K extends CollectionKey>(
    id: string,
    key: K,
  ): readonly CollectionItem<K>[] =>
    (
      read(id)?.components[key] as
        Record<K, readonly CollectionItem<K>[]> | undefined
    )?.[key] ?? [];
  const replace = <K extends CollectionKey>(
    id: string,
    key: K,
    values: readonly CollectionItem<K>[],
  ) => {
    write(id, (node) => ({
      ...node,
      components: { ...node.components, [key]: { [key]: values } },
    }));
  };
  const parent = (id: string): BaseNode | null => {
    const parentId = read(id)?.parentId;
    return parentId ? (read(parentId) ?? null) : null;
  };
  const children = (id: string): BaseNode[] =>
    canonical.getChildIds(id).flatMap((childId) => {
      const node = read(childId);
      return node ? [node] : [];
    });
  // Text bodies follow the private copies: a body edit clones its node first,
  // like every other write here, so the canonical body is never reached.
  const bodies = textBodyAccess((id) => nodeTextBody(read(id)));
  const overrides: Partial<SceneGraphLike> = {
    getNode: read,
    getNodeLive: read,
    readTextBody: bodies.readTextBody,
    getTextBodyRevision: bodies.getTextBodyRevision,
    textBodyFragment: bodies.textBodyFragment,
    editTextBody: (id, edit) => {
      if (!nodeTextBody(read(id))) return false;
      write(id, (node) => node);
      return bodies.editTextBody(id, edit);
    },
    getParent: parent,
    getChildren: children,
    getAncestors: (id) => {
      const result: BaseNode[] = [];
      let current = parent(id);
      while (current) {
        result.push(current);
        current = parent(current.id);
      }
      return result;
    },
    getDescendants: (id) => {
      const result: BaseNode[] = [];
      const visit = (parentId: string) => {
        for (const node of children(parentId)) {
          result.push(node);
          visit(node.id);
        }
      };
      visit(id);
      return result;
    },
    getAllNodes: () =>
      new Map(
        [...canonical.getAllNodes()].map(([id, node]) => [
          id,
          changed.get(id) ?? node,
        ]),
      ),
    batchUpdate: (action) => action(),
    updateNode: (id, partial) => write(id, (node) => ({ ...node, ...partial })),
    updateComponent: (id, key, partial, options) =>
      write(id, (node) => {
        let values = partial;
        if (key === 'transform') {
          const transform = partial as Partial<NodeComponents['transform']>;
          const normalized = normalizeTransformForWrite(node.type, transform);
          if (options?.preserveFractionalTransform) {
            for (const field of ['x', 'y', 'width', 'height'] as const) {
              if (field in transform) normalized[field] = transform[field];
            }
          }
          values = normalized as typeof partial;
        }
        return {
          ...node,
          components: {
            ...node.components,
            [key]: { ...node.components[key], ...values },
          },
        };
      }),
    getCollectionItem: (id, key, itemId) =>
      items(id, key).find((item) => item.referenceId === itemId),
    ensureCollectionItemId: (id, key, index, preferredId) => {
      const current = items(id, key);
      const item = current[index];
      if (item === undefined) return undefined;
      if (item.referenceId !== undefined) return item.referenceId;
      // A legacy row stored without an id: stamp it in this private copy only.
      // The canonical commit stamps its own (see `ensureCollectionItemId`).
      const taken = new Set(current.map((entry) => entry.referenceId));
      const stamped =
        preferredId !== undefined && !taken.has(preferredId)
          ? preferredId
          : mintCollectionItemId(
              new Set([...taken].filter((v): v is string => v !== undefined)),
            );
      replace(
        id,
        key,
        current.map((entry, i) =>
          i === index ? { ...entry, referenceId: stamped } : entry,
        ),
      );
      return stamped;
    },
    replaceCollectionItems: replace,
    updateCollectionItem: (id, key, itemId, partial) =>
      replace(
        id,
        key,
        items(id, key).map((item) =>
          item.referenceId === itemId
            ? { ...item, ...partial, referenceId: itemId }
            : item,
        ),
      ),
    insertCollectionItem: (id, key, item, index) => {
      const next = [...items(id, key)];
      next.splice(index ?? next.length, 0, item);
      replace(id, key, next);
      return item.referenceId;
    },
    removeCollectionItem: (id, key, itemId) =>
      replace(
        id,
        key,
        items(id, key).filter((item) => item.referenceId !== itemId),
      ),
    clearCollectionItemField: (id, key, itemId, field) =>
      replace(
        id,
        key,
        items(id, key).map((item) => {
          if (item.referenceId !== itemId || field === 'referenceId')
            return item;
          const next = { ...item };
          delete next[field];
          return next;
        }),
      ),
  };
  const reads = new Set([
    'getChildIds',
    'getChildIdsLive',
    'getChildEntries',
    'getRootIds',
    'getVersion',
    'getStructuralVersion',
  ]);
  const graph = new Proxy(canonical, {
    get(target, key) {
      if (Object.prototype.hasOwnProperty.call(overrides, key))
        return Reflect.get(overrides, key);
      if (typeof key === 'string' && reads.has(key)) {
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      throw new Error(
        `Unsupported value-preview graph capability: ${String(key)}`,
      );
    },
  });
  return {
    graph,
    applyPatch,
    patchOf,
    patches: () =>
      new Map(
        [...changed.keys()].flatMap((id) => {
          const patch = patchOf(id);
          return Object.keys(patch).length ? [[id, patch] as const] : [];
        }),
      ),
  };
}

/** Sparse fields merge safely over the receiver's latest canonical components. */
function valueSourceComponentDiff(
  before: NodeComponents,
  after: NodeComponents,
): LocalSceneComponentPatch {
  const patch: LocalSceneComponentPatch = {};
  for (const key of Object.keys(after) as (keyof NodeComponents)[]) {
    const next = after[key];
    const previous = before[key];
    if (!next || next === previous) continue;
    if (key === 'text') {
      const text = after.text!;
      if (
        JSON.stringify(textFragmentToPmJson(before.text!.doc)) !==
        JSON.stringify(textFragmentToPmJson(text.doc))
      )
        patch.text = { doc: cloneTextDocFragment(text.doc) };
      continue;
    }
    const fields: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(next)) {
      if (
        JSON.stringify(previous && Reflect.get(previous, field)) !==
        JSON.stringify(value)
      )
        fields[field] = value;
    }
    if (Object.keys(fields).length) Object.assign(patch, { [key]: fields });
  }
  return patch;
}
