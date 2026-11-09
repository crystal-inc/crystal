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
  type TokenResolutionSnapshot,
  type TokenPreviewSelection,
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
import type { WorkspaceDoc } from '../../design-document/WorkspaceDoc';
import {
  consumerAddressKey,
  type ConsumerAddress,
} from '../../indexes/ValueSourceIndex';
import { applyEditIntentsToGraph } from '../applyEditIntents';
import { remapPropertySourceNodeReferences } from './remapPropertySourceNodeReferences';
import {
  collectSceneTargetTokenThemeOverrides,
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
 * A call-local, copy-on-write page plan. Reads canonical graphs and exact
 * consumer occurrences; writes never receive a Workspace mutation capability.
 * null rejects the whole pose at the document fanout bound.
 */
export function planValueSourcePreviews(
  doc: WorkspaceDoc,
  affectedPaths: readonly string[],
  options: ValueSourcePreviewOptions,
): ReadonlyMap<string, ReadonlyMap<string, LocalSceneComponentPatch>> | null {
  const pages = new Map<string, Map<string, ConsumerAddress>>();
  let count = 0;
  for (const path of affectedPaths) {
    for (const address of doc.valueSourceIndex.getConsumersForToken(path)) {
      if (!doc.getPage(address.pageId)) continue;
      let consumers = pages.get(address.pageId);
      if (!consumers) {
        if (pages.size === 64) return null;
        consumers = new Map();
        pages.set(address.pageId, consumers);
      }
      const key = consumerAddressKey(address);
      if (!consumers.has(key) && ++count > 4096) return null;
      consumers.set(key, address);
    }
  }
  // Call-local reuse only: canonical token/mode state cannot change while the
  // pure plan runs, and equivalent occurrence modes resolve the same context.
  const snapshots = new Map<string, TokenResolutionSnapshot>();
  const result = new Map<
    string,
    ReadonlyMap<string, LocalSceneComponentPatch>
  >();
  let entries = 0;
  for (const [pageId, consumers] of pages) {
    const canonical = doc.getPage(pageId)!.sceneGraph;
    const { graph, patches } = createValueSourcePreviewGraph(
      canonical,
      4096 - entries,
    );
    const composites = new Set<string>();
    const resolved: ConsumerAddress[] = [];
    try {
      for (const address of consumers.values()) {
        const original = doc.valueSourceIndex.getSource(address);
        if (!original) continue;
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
        const overrides = collectSceneTargetTokenThemeOverrides(
          doc,
          pageId,
          canonical,
          address.sceneTarget,
        );
        const modeKey = JSON.stringify(
          Object.entries(overrides ?? {}).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        );
        let snapshot = snapshots.get(modeKey);
        if (!snapshot) {
          snapshot = doc.tokenStore.getResolutionSnapshot({
            previewSelection: options.previewSelection,
            ...(overrides ? { themeOverrides: overrides } : {}),
          });
          snapshots.set(modeKey, snapshot);
        }
        const bindingTarget = propertySourceTargetForConsumer(
          address,
          source,
          snapshot,
        );
        try {
          if (bindingTarget) {
            if (bindingTarget.kind === 'composite') {
              const key = JSON.stringify([
                address.sceneTarget,
                source.source,
                bindingTarget,
              ]);
              if (composites.has(key)) continue;
              composites.add(key);
            }
            const resolvedNode = resolveSceneTarget({
              pageId,
              graph,
              components: doc.componentIndex,
              target: address.sceneTarget,
            });
            if (!resolvedNode) continue;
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
            if (!prepared.ok) continue;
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
            if (pure !== null && !snapshot.enabledPaths.has(pure)) continue;
            if (address.sceneTarget.kind !== 'node') continue;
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

/** Canonical topology, detached changed nodes, and no route to durable writes. */
function createValueSourcePreviewGraph(
  canonical: SceneGraphLike,
  capacity: number,
) {
  const changed = new Map<string, BaseNode>();
  const read = (id: string) => changed.get(id) ?? canonical.getNode(id);
  const write = (id: string, update: (node: BaseNode) => BaseNode) => {
    const node = read(id);
    if (node && !changed.has(id) && changed.size >= capacity)
      throw new ValueSourcePreviewLimitExceeded();
    if (node)
      changed.set(
        id,
        update(changed.has(id) ? node : cloneNode(node, 'variant')),
      );
  };
  const items = <K extends CollectionKey>(
    id: string,
    key: K,
  ): readonly CollectionItem<K>[] =>
    (
      read(id)?.components[key] as
        | Record<K, readonly CollectionItem<K>[]>
        | undefined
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
    patches: () =>
      new Map(
        [...changed].flatMap(([id, node]) => {
          const before = canonical.getNode(id);
          if (!before) return [];
          const patch = valueSourceComponentDiff(
            before.components,
            node.components,
          );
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
