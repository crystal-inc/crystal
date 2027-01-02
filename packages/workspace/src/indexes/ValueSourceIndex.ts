import {
  getOrCreateSet,
  sceneTargetKey,
  type NodeLifecycleHooks,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  bindingTargetKey,
  parseBindingTargetKey,
  propertyTargetToBindingTarget,
  valueSourceReferences,
  type BindingTarget,
} from '@repo/engine/tokens';
import type { BaseNode, NodeComponents, ValueSource } from '@repo/engine/nodes';
import type { PropertySourceDiagnostics } from './PropertySourceDiagnostics';

/** Exact authored-source slot, including virtual instance-layer ownership. */
export interface ConsumerAddress {
  readonly pageId: string;
  readonly sceneTarget: SceneTarget;
  readonly bindingTarget: BindingTarget;
}

/** One authored-source slot with the source it holds. */
export interface ValueSourceConsumer {
  readonly address: ConsumerAddress;
  readonly source: ValueSource;
}

interface IndexedConsumer extends ValueSourceConsumer {
  readonly paths: ReadonlySet<string>;
}

/** The consumers of one path, by key. */
interface PathConsumers {
  readonly byKey: Map<string, IndexedConsumer>;
  /** `byKey` in key order, once asked for and until it changes. */
  ordered: readonly ValueSourceConsumer[] | null;
}

/** A layer whose change can move how bindings resolve. */
export interface ChangedBindingScope {
  readonly pageId: string;
  readonly nodeId: string;
  /** Whether what its descendants inherit moved as well. */
  readonly descendants: boolean;
}

/** Past this many changed layers a check of every binding costs no more. */
const MAX_CHANGED_SCOPES = 4_096;

/** The components descendants resolve through; any other is the layer's own. */
const INHERITED_COMPONENTS: ReadonlySet<keyof NodeComponents> = new Set([
  'themeOverrides',
  'instance',
  'instanceOverrides',
  'componentProperties',
  'componentSet',
]);

/** Collision-safe stable identity shared by index, propagation and diagnostics. */
export function consumerAddressKey(address: ConsumerAddress): string {
  return JSON.stringify([
    address.pageId,
    sceneTargetKey(address.sceneTarget),
    bindingTargetKey(address.bindingTarget),
  ]);
}

/**
 * Auto-maintained reverse index: tokenPath → exact authored-source slots.
 * Stays in sync via NodeLifecycleHooks attached to each page's SceneGraph.
 *
 * A node carries a `valueSources.sources` bag where each entry holds a source
 * STRING that may reference 0..n tokens: a pure binding references exactly
 * one (`{spacing.base}`), an expression references several (`{a} * {b}`), and
 * a literal references none (`1rem`). Every referenced path is extracted from
 * each source through the canonical ValueSource traversal and tracked
 * independently.
 *
 * `consumerKeysByNode` is the bounded reverse lookup used for node/page
 * removal; ordinary propagation never scans the scene graph.
 */
export class ValueSourceIndex {
  private consumersByPath = new Map<string, PathConsumers>();
  private consumersByKey = new Map<string, IndexedConsumer>();
  private consumerKeysByNode = new Map<string, Set<string>>();
  private readonly diagnostics: PropertySourceDiagnostics | undefined;
  private readonly graphs = new Map<string, SceneGraphLike>();
  /** Layers changed since `takeChangedScopes`; `null` when they are not all known. */
  private changedScopes: Map<string, ChangedBindingScope> | null = null;

  constructor(diagnostics?: PropertySourceDiagnostics) {
    this.diagnostics = diagnostics;
  }

  /** Owner key of the reverse lookup. Ids carry no NUL (entity keys rely on
   * that too), so the separator is collision-free and costs no encoding: a
   * cold page asks this of every node it holds. */
  private nodeKey(pageId: string, nodeId: string): string {
    return `${pageId}\u0000${nodeId}`;
  }

  untrackNode(pageId: string, nodeId: string): void {
    const key = this.nodeKey(pageId, nodeId);
    for (const consumerKey of this.consumerKeysByNode.get(key) ?? []) {
      this.untrackConsumer(consumerKey);
    }
    this.consumerKeysByNode.delete(key);
  }

  /** Refresh one transaction-visible node before deferred graph lifecycle hooks run. */
  refreshNode(
    pageId: string,
    nodeId: string,
    graph: SceneGraphLike | undefined,
  ): void {
    const node = graph?.getNode(nodeId);
    if (node) this.reconcileConsumersForNode(pageId, node);
    else this.untrackNode(pageId, nodeId);
  }

  getConsumersForToken(tokenPath: string): readonly ConsumerAddress[] {
    return this.getSourcedConsumersForToken(tokenPath).map(
      ({ address }) => address,
    );
  }

  /**
   * The consumers of a path with their sources. A slot whose source references
   * several paths is the same object under each of them.
   */
  getSourcedConsumersForToken(
    tokenPath: string,
  ): readonly ValueSourceConsumer[] {
    const consumers = this.consumersByPath.get(tokenPath);
    if (!consumers) return [];
    consumers.ordered ??= [...consumers.byKey]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([, consumer]) => consumer);
    return consumers.ordered;
  }

  getAllConsumers(): readonly ConsumerAddress[] {
    return [...this.consumersByKey]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([, consumer]) => consumer.address);
  }

  /** Sources owned by this scene node, including overrides on its virtual instance layers. */
  getConsumersForNode(
    pageId: string,
    nodeId: string,
  ): readonly ConsumerAddress[] {
    return [
      ...(this.consumerKeysByNode.get(this.nodeKey(pageId, nodeId)) ?? []),
    ]
      .sort((left, right) => left.localeCompare(right))
      .flatMap((key) => {
        const consumer = this.consumersByKey.get(key);
        return consumer ? [consumer.address] : [];
      });
  }

  /** Bounded exact-target lookup used by composite propagation diagnostics. */
  getConsumersForSceneTarget(
    pageId: string,
    sceneTarget: SceneTarget,
  ): readonly ConsumerAddress[] {
    const ownerId =
      sceneTarget.kind === 'node' ? sceneTarget.nodeId : sceneTarget.instanceId;
    const targetKey = sceneTargetKey(sceneTarget);
    return this.getConsumersForNode(pageId, ownerId).filter(
      (address) => sceneTargetKey(address.sceneTarget) === targetKey,
    );
  }

  getSource(address: ConsumerAddress): ValueSource | undefined {
    return this.consumersByKey.get(consumerAddressKey(address))?.source;
  }

  /**
   * The layers changed since the last call, on any page and by any writer, in
   * every way that can alter how a binding resolves: all but a layer's own
   * `transform`, which resolution never reads. `null` when they are not all
   * known: a page came or went, too many changed, or a page's graph is not a
   * complete projection of its records, because a rejected batch fires no hooks.
   */
  takeChangedScopes(): readonly ChangedBindingScope[] | null {
    let complete = true;
    for (const graph of this.graphs.values())
      if (graph.hasCompleteShadowProjection?.() === false) complete = false;
    const changed = complete ? this.changedScopes : null;
    this.changedScopes = complete ? new Map() : null;
    return changed && [...changed.values()];
  }

  private noteChanged(
    pageId: string,
    nodeId: string,
    descendants: boolean,
  ): void {
    const changed = this.changedScopes;
    if (changed === null) return;
    const key = this.nodeKey(pageId, nodeId);
    const known = changed.get(key);
    if (known && (known.descendants || !descendants)) return;
    changed.set(key, { pageId, nodeId, descendants });
    if (changed.size > MAX_CHANGED_SCOPES) this.changedScopes = null;
  }

  clear(): void {
    this.changedScopes = null;
    this.graphs.clear();
    this.consumersByPath.clear();
    this.consumersByKey.clear();
    this.consumerKeysByNode.clear();
  }

  /** Full rebuild for a page: scan all nodes in the graph. */
  rebuildPage(pageId: string, graph: SceneGraphLike): void {
    this.removePage(pageId);
    this.graphs.set(pageId, graph);
    for (const [, node] of graph.getAllNodes()) {
      this.reconcileConsumersForNode(pageId, node);
    }
  }

  /** Remove all entries for a page (when page is deleted). */
  removePage(pageId: string): void {
    this.changedScopes = null;
    this.graphs.delete(pageId);
    for (const address of this.getAllConsumers()) {
      if (address.pageId !== pageId) continue;
      this.untrackConsumer(consumerAddressKey(address));
    }
  }

  /**
   * Create lifecycle hooks that keep the index in sync for a given pageId.
   * Fed to `SceneGraph.setHooks` by the enclosing WorkspaceDoc.
   */
  createHooksForPage(
    pageId: string,
    getGraph: () => SceneGraphLike,
  ): NodeLifecycleHooks {
    return {
      onNodeAdded: (node) => {
        this.noteChanged(pageId, node.id, true);
        this.reconcileConsumersForNode(pageId, node);
      },
      onNodeRemoved: (nodeId, node) => {
        // The instances of a set that is gone can no longer be found from it.
        if (node.components.componentSet) this.changedScopes = null;
        else if (node.parentId !== null)
          this.noteChanged(pageId, node.parentId, false);
        this.untrackNode(pageId, nodeId);
      },
      onNodeMetadataChanged: (nodeId) => {
        this.noteChanged(pageId, nodeId, false);
      },
      onNodeReparented: (nodeId, previousParentId) => {
        this.noteChanged(pageId, nodeId, true);
        if (previousParentId !== null)
          this.noteChanged(pageId, previousParentId, false);
      },
      onComponentChanged: (nodeId, componentKey) => {
        if (componentKey !== 'transform')
          this.noteChanged(
            pageId,
            nodeId,
            INHERITED_COMPONENTS.has(componentKey),
          );
        if (
          componentKey !== 'valueSources' &&
          componentKey !== 'instanceOverrides'
        ) {
          return;
        }
        const graph = getGraph();
        const currentNode = graph.getNode(nodeId);
        if (currentNode) this.reconcileConsumersForNode(pageId, currentNode);
      },
    };
  }

  private reconcileConsumersForNode(pageId: string, node: BaseNode): void {
    const nodeId = node.id;
    const ownerKey = this.nodeKey(pageId, nodeId);
    const previous = this.consumerKeysByNode.get(ownerKey);
    // Most nodes consume nothing and never did: there is nothing to reconcile,
    // and a cold-loaded page asks this of every node it holds.
    if (
      previous === undefined &&
      node.components.valueSources === undefined &&
      !node.components.instanceOverrides?.properties.length
    )
      return;
    const previousKeys = new Set(previous ?? []);
    const next = new Map<string, IndexedConsumer>();
    for (const [key, { address, source }] of nodeValueSourceConsumers(
      pageId,
      node,
    ))
      next.set(key, {
        address,
        source,
        paths: new Set(valueSourceReferences(source)),
      });
    for (const key of previousKeys) {
      if (!next.has(key)) this.untrackConsumer(key);
    }
    for (const [key, consumer] of next) {
      const previous = this.consumersByKey.get(key);
      if (
        previous &&
        previous.source === consumer.source &&
        setsEqual(previous.paths, consumer.paths)
      ) {
        continue;
      }
      if (previous) this.untrackConsumer(key);
      this.consumersByKey.set(key, consumer);
      this.diagnostics?.consumerTracked(consumer.address, consumer.source, key);
      getOrCreateSet(this.consumerKeysByNode, ownerKey).add(key);
      for (const path of consumer.paths) {
        let consumers = this.consumersByPath.get(path);
        if (!consumers) {
          consumers = { byKey: new Map(), ordered: null };
          this.consumersByPath.set(path, consumers);
        }
        consumers.byKey.set(key, consumer);
        consumers.ordered = null;
      }
    }
  }

  private untrackConsumer(key: string): void {
    const consumer = this.consumersByKey.get(key);
    if (!consumer) return;
    this.diagnostics?.consumerUntracked(consumer.address);
    for (const path of consumer.paths) {
      const consumers = this.consumersByPath.get(path);
      if (!consumers) continue;
      consumers.byKey.delete(key);
      consumers.ordered = null;
      if (consumers.byKey.size === 0) this.consumersByPath.delete(path);
    }
    this.consumersByKey.delete(key);
    const nodeId =
      consumer.address.sceneTarget.kind === 'node'
        ? consumer.address.sceneTarget.nodeId
        : consumer.address.sceneTarget.instanceId;
    const ownerKey = this.nodeKey(consumer.address.pageId, nodeId);
    const ownerConsumers = this.consumerKeysByNode.get(ownerKey);
    ownerConsumers?.delete(key);
    if (ownerConsumers?.size === 0) this.consumerKeysByNode.delete(ownerKey);
  }
}

/**
 * The authored-source slots one node declares, keyed by `consumerAddressKey`:
 * its own `valueSources` and the bound values of its instance overrides.
 */
export function nodeValueSourceConsumers(
  pageId: string,
  node: BaseNode,
): Map<
  string,
  { readonly address: ConsumerAddress; readonly source: ValueSource }
> {
  const nodeId = node.id;
  const result = new Map<
    string,
    { readonly address: ConsumerAddress; readonly source: ValueSource }
  >();
  for (const [bindingKey, source] of Object.entries(
    node.components.valueSources?.sources ?? {},
  )) {
    let bindingTarget: BindingTarget;
    try {
      bindingTarget = parseBindingTargetKey(bindingKey);
    } catch {
      continue;
    }
    const address: ConsumerAddress = {
      pageId,
      sceneTarget: { kind: 'node', nodeId },
      bindingTarget,
    };
    result.set(consumerAddressKey(address), { address, source });
  }
  for (const override of node.components.instanceOverrides?.properties ?? []) {
    if (
      override.value.kind !== 'value' ||
      override.value.valueSource === undefined
    ) {
      continue;
    }
    const bindingTarget = propertyTargetToBindingTarget(override.property);
    if (bindingTarget === null) continue;
    const sceneTarget: SceneTarget =
      override.layerPath.length === 0
        ? { kind: 'node', nodeId }
        : {
            kind: 'instance-layer',
            instanceId: nodeId,
            layerPath: override.layerPath,
          };
    const address: ConsumerAddress = { pageId, sceneTarget, bindingTarget };
    result.set(consumerAddressKey(address), {
      address,
      source: override.value.valueSource,
    });
  }
  return result;
}

function setsEqual(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): boolean {
  return (
    left.size === right.size && [...left].every((value) => right.has(value))
  );
}
