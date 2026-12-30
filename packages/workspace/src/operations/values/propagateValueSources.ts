/**
 * Re-resolve bound node properties when tokens or modes change.
 *
 * A node carries a `valueSources.sources` bag: each entry maps a targetKey
 * (e.g. `"transform:width"`, `"text:fontSize"`) to a `ValueSource`
 * (`{ source, subField?, modifier? }`). The source string may reference 0..n
 * tokens; when those tokens (or the active mode) change we walk every
 * affected node and re-run `resolveAndWriteSource` per entry so the cached
 * component value tracks the new resolution.
 *
 * This is pure doc / index / store / graph orchestration: no React, no editor
 * state. It lives in `@repo/workspace` because it composes the
 * `ValueSourceIndex`, the `TokenStore`, and each page's `SceneGraph` write
 * path, all of which are workspace-owned.
 *
 * The inner resolve uses the engine's direct, unit-faithful
 * `resolveAndWriteSource` (atomic path keeps the literal's unit until the
 * single narrow inside `writeResolvedValue`; composite path picks `subField`).
 */

import { resolveSceneTarget, type SceneGraphLike } from '@repo/engine/scene';
import {
  EditIntentRejectedError,
  planEditIntents,
} from '@repo/engine/operations';
import type { ValueSource } from '@repo/engine/nodes';
import {
  compositePropertySourceTargetForBinding,
  compositePropertySourceTargetForToken,
  diffTokenResolutionEnvironments,
  isPropertySourceTarget,
  preparePropertySource,
  resolvePropertySourceNode,
  type PropertySourceError,
  type PropertySourceResult,
  resolveAndWriteSource,
  asPureReference,
  type TokenPreviewOwner,
  type TokenPreviewSelection,
  type TokenResolutionEnvironment,
  type TokenResolutionSnapshot,
  type TokenStore,
  type TokenThemePair,
  propertyTargetForBindingTarget,
} from '@repo/engine/tokens';
import { compositeSourceKey } from './compositeSourceKey';
import type { ValueSourceWorkspace } from '../../design-document/WorkspaceSceneView';
import {
  consumerAddressKey,
  type ConsumerAddress,
} from '../../indexes/ValueSourceIndex';
import type { WorkspaceMutationContext } from '../../mutations/WorkspaceMutationContext';
import {
  writeInSlices,
  type SliceWriter,
  type WriteSlices,
} from '../writeInSlices';
import { setPropertySource } from './setPropertySource';
import { createAlikePaintSettler } from './settleAlikePaints';
import {
  getNodeAwareResolutionSnapshot,
  toPropertySourceTokenSnapshot,
} from './effectiveTokenSnapshot';

export interface ValueSourcePropagationOptions {
  readonly excludePreviewOwner?: TokenPreviewOwner;
  readonly previewSelection?: TokenPreviewSelection;
  /** Product-layer capability for settling the existing geometry projection in the same action. */
  readonly onConsumersResolved?: (
    pageId: string,
    graph: SceneGraphLike,
    consumers: readonly ConsumerAddress[],
  ) => void;
}

export type ValueSourceResolutionSnapshot = TokenResolutionEnvironment;

/** A binding the write declared whose layer refused it. */
export interface DeclaredValueSourceRefusal {
  readonly address: ConsumerAddress;
  readonly error: EditIntentRejectedError;
}

/**
 * Bindings the write itself declared that their layers refuse. Thrown once
 * propagation has planned every declared binding, so a caller learns all of
 * them from one attempt; it is the first refusal, so existing handlers of
 * {@link EditIntentRejectedError} still see the action refused.
 */
export class DeclaredValueSourcesRejectedError extends EditIntentRejectedError {
  readonly refusals: readonly DeclaredValueSourceRefusal[];

  constructor(refusals: readonly DeclaredValueSourceRefusal[]) {
    const first = refusals[0]!.error;
    super(first.intent, first.decision);
    this.name = 'DeclaredValueSourcesRejectedError';
    this.refusals = refusals;
  }
}

/**
 * Re-resolve every node whose value sources reference one of `changedPaths`.
 *
 * Collects affected nodes per page via the value-source index, then re-runs
 * each affected node's value sources inside a single `batchUpdate` per page
 * (one shadow rebuild). No-op for pages or nodes that have been removed since
 * the index was populated.
 */
export function propagateValueSources(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  changedPaths: Set<string>,
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  return propagateConsumerValueSources(
    doc,
    mutation,
    consumersForChangedPaths(doc, changedPaths, options),
    options,
  );
}

export function consumersForChangedPaths(
  doc: ValueSourceWorkspace,
  changedPaths: Set<string>,
  options: ValueSourcePropagationOptions = {},
): ConsumerAddress[] {
  // Removed Tokens are absent from the dependency index; settle their direct consumers too.
  const paths = new Set([
    ...changedPaths,
    ...doc.tokenStore.getAffectedTokenPaths(changedPaths, options),
  ]);
  return Array.from(paths).flatMap((path) => [
    ...doc.valueSourceIndex.getConsumersForToken(path),
  ]);
}

/**
 * Re-resolve every indexed consumer. A Token store change goes through
 * `captureValueSourceResolutions` + `propagateChangedValueSources`, which fall
 * back to this only when the change can move every value; this is for settling
 * a document whose consumers were never resolved. Walks the reverse index,
 * never the document graph.
 */
export function propagateAllValueSources(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  return propagateConsumerValueSources(
    doc,
    mutation,
    doc.valueSourceIndex.getAllConsumers(),
    options,
  );
}

/**
 * Settle the given bindings. Propagation re-evaluates declarations the
 * document already carries, so it never refuses the write that moved them: a
 * binding whose layer no longer takes edits (an override on a layer its new
 * source does not draw) keeps its last value and records why. Only a binding
 * DECLARED by the same write, listed in `declared`, refuses it when its layer
 * cannot take it: the declaration itself is the invalid input.
 */
export function propagateConsumerValueSources(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  consumers: readonly ConsumerAddress[],
  options: ValueSourcePropagationOptions = {},
  declared: readonly ConsumerAddress[] = [],
): readonly PropertySourceResult[] {
  const work = prepareConsumerPropagation(
    doc,
    mutation,
    consumers,
    options,
    declared,
  );
  work.writeSlice(() => true);
  return work.results;
}

/** Resolve complete bindings in batches while keeping the caller's atomic action open. */
export async function propagateConsumerValueSourcesInSlices(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  consumers: readonly ConsumerAddress[],
  slices: WriteSlices,
  options: ValueSourcePropagationOptions = {},
  declared: readonly ConsumerAddress[] = [],
): Promise<readonly PropertySourceResult[]> {
  const work = prepareConsumerPropagation(
    doc,
    mutation,
    consumers,
    options,
    declared,
  );
  await writeInSlices(slices, work.writeSlice);
  return work.results;
}

function prepareConsumerPropagation(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  consumers: readonly ConsumerAddress[],
  options: ValueSourcePropagationOptions,
  declared: readonly ConsumerAddress[],
): { results: PropertySourceResult[]; writeSlice: SliceWriter } {
  const declaredKeys = new Set(declared.map(consumerAddressKey));
  const refusals: DeclaredValueSourceRefusal[] = [];
  const consumersByPage = new Map<string, Map<string, ConsumerAddress>>();
  for (const address of [...declared, ...consumers]) {
    const page = consumersByPage.get(address.pageId);
    const key = consumerAddressKey(address);
    if (page) page.set(key, address);
    else consumersByPage.set(address.pageId, new Map([[key, address]]));
  }

  const results: PropertySourceResult[] = [];
  const settlePaint = createAlikePaintSettler(doc);
  function* pageWriters(): Generator<SliceWriter, void, void> {
    for (const [pageId, page] of consumersByPage) {
      if (!doc.getPage(pageId)) continue;
      const graph = mutation.scene(pageId);
      const source = doc.getPage(pageId)!.sceneGraph;
      const preparedComposites = new Set<string>();
      const resolvedConsumers: ConsumerAddress[] = [];
      const addresses = page.values();
      let next = addresses.next();
      yield (more) => {
        // A peer may remove the page while an earlier slice yields.
        if (doc.getPage(pageId)?.sceneGraph !== source) return false;
        graph.batchUpdate(() => {
          while (!next.done) {
            const address = next.value;
            const resolved = resolveAndWriteConsumer(
              doc,
              mutation,
              doc.tokenStore,
              graph,
              address,
              preparedComposites,
              settlePaint,
              options,
              declaredKeys.has(consumerAddressKey(address)) ? refusals : null,
            );
            results.push(...resolved);
            if (resolved.some(({ ok }) => ok)) resolvedConsumers.push(address);
            next = addresses.next();
            if (!more()) break;
          }
        });
        if (next.done && resolvedConsumers.length > 0) {
          options.onConsumersResolved?.(pageId, graph, resolvedConsumers);
        }
        return !next.done;
      };
    }
  }

  const pages = pageWriters();
  let current = pages.next();
  return {
    results,
    writeSlice(more) {
      while (!current.done) {
        let hasBudget = true;
        const remaining = current.value(() => (hasBudget = more()));
        if (remaining) return true;
        current = pages.next();
        if (!hasBudget) break;
      }
      // Planning refuses before writing, so the refused bindings left nothing
      // behind; the caller's atomic rolls back what the others wrote.
      if (current.done && refusals.length > 0)
        throw new DeclaredValueSourcesRejectedError(refusals);
      return !current.done;
    },
  };
}

/**
 * Capture what every resolution context reads, before a Token Set, Token
 * Theme, status, order or base-font-size change. O(Tokens), independent of
 * how many consumers the document holds.
 */
export function captureValueSourceResolutions(
  doc: ValueSourceWorkspace,
  options: ValueSourcePropagationOptions = {},
): ValueSourceResolutionSnapshot {
  return doc.tokenStore.captureResolutionEnvironment(resolutionLens(options));
}

/** Re-resolve the consumers whose resolution inputs can differ since `before`. */
export function propagateChangedValueSources(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  before: ValueSourceResolutionSnapshot,
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  return propagateConsumerValueSources(
    doc,
    mutation,
    consumersForChangedContext(doc, before, options),
    options,
  );
}

/**
 * The consumers reachable, through the reverse Token reference closure, from
 * every path the change can make resolve differently in any context. Only a
 * change that can move every value (the base font size, Token Theme validity)
 * answers every consumer.
 */
export function consumersForChangedContext(
  doc: ValueSourceWorkspace,
  before: ValueSourceResolutionSnapshot,
  options: ValueSourcePropagationOptions = {},
): ConsumerAddress[] {
  const change = diffTokenResolutionEnvironments(
    before,
    doc.tokenStore.captureResolutionEnvironment(resolutionLens(options)),
  );
  if (change.kind === 'all') return [...doc.valueSourceIndex.getAllConsumers()];
  const consumers =
    change.paths.size === 0
      ? []
      : consumersForChangedPaths(doc, new Set(change.paths), options);
  if (change.themes)
    consumers.push(
      ...consumersInTokenThemeScope(
        doc,
        nodesNamingTokenThemes(doc, change.themes),
      ),
    );
  return consumers;
}

/**
 * The nodes whose own Theme override names one of `themes` in its Group, or
 * that carry an override for a layer's Theme naming one of their ids. Read
 * from the component index, so pages whose graph is not loaded are not read.
 */
function nodesNamingTokenThemes(
  doc: ValueSourceWorkspace,
  themes: readonly TokenThemePair[],
): { pageId: string; nodeId: string }[] {
  const nodes = new Map<string, { pageId: string; nodeId: string }>();
  for (const { groupId, themeId } of themes) {
    for (const address of doc.componentRegistry.getThemeReferences(themeId)) {
      const node = doc
        .getPage(address.pageId)
        ?.sceneGraph.getNode(address.nodeId);
      const own =
        node?.components.themeOverrides?.overrides[groupId] === themeId;
      if (own || node?.components.instanceOverrides)
        nodes.set(`${address.pageId}\u0000${address.nodeId}`, address);
    }
  }
  return [...nodes.values()];
}

interface TokenThemeScopeRoot {
  readonly pageId: string;
  readonly nodeId: string;
  /** `false`: nothing its descendants inherit moved, so only the node counts. */
  readonly descendants?: boolean;
}

/**
 * The consumers whose Token Theme override chain can pass through `roots`:
 * each root's subtree and, when that subtree sits in or holds a component set,
 * every instance that renders the set, through its source or a slot swapped
 * to it, transitively. Use after a node's own override or its place in the
 * tree changes. Each node and set is visited once per call.
 */
export function consumersInTokenThemeScope(
  doc: ValueSourceWorkspace,
  roots: Iterable<TokenThemeScopeRoot>,
): ConsumerAddress[] {
  const consumers: ConsumerAddress[] = [];
  const queued = new Set<string>();
  const covered = new Set<string>();
  const climbed = new Set<string>();
  const sets = new Set<string>();
  const queue: TokenThemeScopeRoot[] = [];
  const key = (pageId: string, nodeId: string) => `${pageId}\u0000${nodeId}`;
  const enqueue = (root: TokenThemeScopeRoot) => {
    const id = key(root.pageId, root.nodeId);
    if (queued.has(id)) return;
    // A node queued for itself alone can still be reached with its subtree.
    if (root.descendants !== false) queued.add(id);
    queue.push(root);
  };
  const visitSet = (pageId: string, nodeId: string): void => {
    const id = key(pageId, nodeId);
    if (sets.has(id)) return;
    sets.add(id);
    for (const instance of doc.componentIndex.getInstances({ pageId, nodeId }))
      enqueue(instance);
    for (const reference of doc.componentRegistry.getSwapReferences(nodeId)) {
      // A set's instanceSwap default reaches every instance of that set.
      if (doc.componentRegistry.getComponentSet(reference))
        visitSet(reference.pageId, reference.nodeId);
      else enqueue(reference);
    }
  };
  for (const root of roots) enqueue(root);
  for (let index = 0; index < queue.length; index++) {
    const { pageId, nodeId, descendants } = queue[index]!;
    const graph = doc.getPage(pageId)?.sceneGraph;
    const root = graph?.getNode(nodeId);
    if (!graph || !root) continue;
    // Climb until an ancestor whose own chain an earlier node already climbed.
    climbed.add(key(pageId, nodeId));
    let parent =
      root.parentId === null ? undefined : graph.getNode(root.parentId);
    while (parent) {
      if (parent.components.componentSet) visitSet(pageId, parent.id);
      if (climbed.has(key(pageId, parent.id))) break;
      climbed.add(key(pageId, parent.id));
      parent =
        parent.parentId === null ? undefined : graph.getNode(parent.parentId);
    }
    if (descendants === false) {
      if (covered.has(key(pageId, nodeId))) continue;
      if (root.components.componentSet) visitSet(pageId, nodeId);
      consumers.push(
        ...doc.valueSourceIndex.getConsumersForNode(pageId, nodeId),
      );
      continue;
    }
    // Collect the subtree, skipping any part an earlier root already collected.
    const stack = [nodeId];
    while (stack.length > 0) {
      const id = stack.pop()!;
      if (covered.has(key(pageId, id))) continue;
      covered.add(key(pageId, id));
      const node = graph.getNode(id);
      if (!node) continue;
      if (node.components.componentSet) visitSet(pageId, id);
      consumers.push(...doc.valueSourceIndex.getConsumersForNode(pageId, id));
      const children = graph.getChildIds(id);
      for (let child = children.length - 1; child >= 0; child--)
        stack.push(children[child]!);
    }
  }
  return consumers;
}

function resolutionLens(options: ValueSourcePropagationOptions) {
  return {
    ...(options.excludePreviewOwner === undefined
      ? {}
      : { excludePreviewOwner: options.excludePreviewOwner }),
    ...(options.previewSelection === undefined
      ? {}
      : { previewSelection: options.previewSelection }),
  };
}

/**
 * Bring Property diagnostics up to date after an undo or redo. Visits the
 * bindings a scene change since the last check can reach, and those diagnosed
 * then or since; every binding once a Token or a page changed.
 */
export function refreshPropertySourceDiagnostics(
  doc: ValueSourceWorkspace,
): void {
  const pending = doc.propertySourceDiagnostics.bindingsToCheck(
    doc.tokenStore.getVersion(),
  );
  const scopes = doc.valueSourceIndex.takeChangedScopes();
  if (pending === null || scopes === null)
    checkPropertySources(doc, doc.valueSourceIndex.getAllConsumers());
  else
    checkPropertySources(doc, [
      ...pending,
      ...consumersInTokenThemeScope(doc, scopes),
    ]);
}

/**
 * Recompute runtime-only Property diagnostics after undo/redo changes Token
 * participation or cascade order. This is deliberately read-only: Yjs has
 * already restored every persisted Set and Property value, while diagnostics
 * live outside history and must be derived again from the exact consumer
 * index through the same canonical Property preparation pipeline.
 */
export function reconcileAllPropertySourceDiagnostics(
  doc: ValueSourceWorkspace,
): void {
  // Taken first: a page this check loads makes the next one start over.
  doc.valueSourceIndex.takeChangedScopes();
  checkPropertySources(doc, doc.valueSourceIndex.getAllConsumers());
}

/** Check each of `addresses`; no other binding's answer can have moved. */
function checkPropertySources(
  doc: ValueSourceWorkspace,
  addresses: readonly ConsumerAddress[],
): void {
  const store = doc.tokenStore;
  const tokenVersion = store.getVersion();
  doc.propertySourceDiagnostics.checkStarted();
  for (const address of addresses) {
    const page = doc.getPage(address.pageId);
    const source = doc.valueSourceIndex.getSource(address);
    if (!page || !source) continue;
    const snapshot = getNodeAwareResolutionSnapshot(
      doc,
      address.pageId,
      address.sceneTarget,
    );
    const pureRef = asPureReference(source.source);
    const referencedType =
      pureRef === null ? undefined : snapshot.flatContext.get(pureRef)?.type;
    const compositeTarget =
      source.subField === undefined
        ? null
        : referencedType === undefined
          ? compositePropertySourceTargetForBinding(address.bindingTarget)
          : (compositePropertySourceTargetForBinding(address.bindingTarget) ??
            compositePropertySourceTargetForToken(referencedType));
    const propertyTarget =
      compositeTarget ??
      (isPropertySourceTarget(address.bindingTarget)
        ? address.bindingTarget
        : null);
    if (!propertyTarget) {
      doc.propertySourceDiagnostics.resolve(address);
      continue;
    }
    const resolvedNode = resolveSceneTarget({
      pageId: address.pageId,
      graph: page.sceneGraph,
      components: doc.componentIndex,
      target: address.sceneTarget,
    });
    const currentNode =
      resolvedNode &&
      resolvePropertySourceNode(
        {
          pageId: address.pageId,
          graph: page.sceneGraph,
          components: doc.componentIndex,
        },
        resolvedNode,
      );
    const result = preparePropertySource({
      sceneTarget: address.sceneTarget,
      bindingTarget: propertyTarget,
      authoredSource: source.source,
      tokenSnapshot: toPropertySourceTokenSnapshot(snapshot),
      environment: { baseFontSize: store.getBaseFontSize() },
      preserveOverrides: compositeTarget !== null,
      ...(currentNode ? { currentNode } : {}),
      ...(source.modifier === undefined ? {} : { modifier: source.modifier }),
    });
    if (!result.ok) {
      doc.propertySourceDiagnostics.record(address, source, result.error);
      continue;
    }
    // A layer the restored state no longer draws cannot take the value.
    if (resolvedNode === undefined) {
      doc.propertySourceDiagnostics.record(
        address,
        source,
        unwritableDiagnostic(address),
      );
      continue;
    }
    // A clean binding stays clean. A diagnosed one is cleared only when its
    // layer takes the value and already holds what the binding produces, as
    // the settle's planner decides. Otherwise the diagnostic says what is
    // wrong now, never the cause the restored state no longer has.
    if (doc.propertySourceDiagnostics.get(address) === undefined) continue;
    const plan = planEditIntents(
      {
        pageId: address.pageId,
        graph: page.sceneGraph,
        components: doc.componentIndex,
        reevaluation: true,
      },
      result.value.intents,
      resolvedNode,
    );
    if (!plan.ok)
      doc.propertySourceDiagnostics.record(
        address,
        source,
        unwritableDiagnostic(address),
      );
    else if (plan.plans.length === 0)
      doc.propertySourceDiagnostics.resolve(address);
    else
      doc.propertySourceDiagnostics.record(
        address,
        source,
        staleValueDiagnostic(address),
      );
  }
  doc.propertySourceDiagnostics.checkFinished(tokenVersion);
}

/**
 * Walk up from `nodeId` through the graph and merge every ancestor's
 * `themeOverrides.overrides` map (nearest ancestor wins per
 * collection). Returns `null` when no ancestor has overrides: callers
 * should fall back to the global flat context in that case.
 *
 * Ported verbatim from the former client propagation helper: the
 * `themeOverrides` component is unchanged.
 */
function resolveAndWriteConsumer(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  store: TokenStore,
  graph: SceneGraphLike,
  address: ConsumerAddress,
  preparedComposites: Set<string>,
  settlePaint: ReturnType<typeof createAlikePaintSettler>,
  options: ValueSourcePropagationOptions,
  /** Where a binding the write declared reports its refusal; `null` when carried. */
  refusals: DeclaredValueSourceRefusal[] | null,
): readonly PropertySourceResult[] {
  const declared = refusals !== null;
  const pageId = address.pageId;
  const nodeId =
    address.sceneTarget.kind === 'node'
      ? address.sceneTarget.nodeId
      : address.sceneTarget.instanceId;
  const node = graph.getNode(nodeId);
  const entry = doc.valueSourceIndex.getSource(address);
  if (!node || !entry) return [];
  const propertySourceResults: PropertySourceResult[] = [];

  // If any ancestor (or this node) carries `themeOverrides`, resolve
  // with a per-node context that layers those overrides over the global
  // active modes. Otherwise the cheap cached global context is fine.
  const snapshot = getNodeAwareResolutionSnapshot(
    doc,
    pageId,
    address.sceneTarget,
    options,
  );
  const { flatContext: context, enabledPaths } = snapshot;
  const baseFontSize = store.getBaseFontSize();
  const target = address.bindingTarget;
  const pureRef = asPureReference(entry.source);
  const propertyTarget = propertySourceTargetForConsumer(
    address,
    entry,
    snapshot,
  );
  const compositeTarget =
    propertyTarget?.kind === 'composite' ? propertyTarget : null;
  if (entry.subField !== undefined && compositeTarget !== null) {
    const compositeKey = compositeSourceKey(
      address,
      entry.source,
      compositeTarget,
    );
    if (!preparedComposites.has(compositeKey)) {
      preparedComposites.add(compositeKey);
      const result = settleUnlessUnwritable(doc, address, entry, refusals, () =>
        setPropertySource(doc, mutation, {
          pageId,
          sceneTarget: address.sceneTarget,
          bindingTarget: compositeTarget,
          preserveOverrides: true,
          reevaluation: !declared,
          authoredSource: entry.source,
          tokenSnapshot: toPropertySourceTokenSnapshot(snapshot),
          ...(entry.modifier === undefined ? {} : { modifier: entry.modifier }),
        }),
      );
      if (result) {
        propertySourceResults.push(result);
        updateCompositeDiagnostics(doc, address, entry, result);
      } else {
        // Another part of the composite may still be writable.
        preparedComposites.delete(compositeKey);
      }
    }
    return propertySourceResults;
  }
  if (propertyTarget && compositeTarget === null) {
    const settle = () =>
      settleUnlessUnwritable(doc, address, entry, refusals, () =>
        setPropertySource(doc, mutation, {
          pageId,
          sceneTarget: address.sceneTarget,
          bindingTarget: propertyTarget,
          authoredSource: entry.source,
          reevaluation: !declared,
          tokenSnapshot: toPropertySourceTokenSnapshot(snapshot),
          ...(entry.modifier === undefined ? {} : { modifier: entry.modifier }),
        }),
      );
    const result = declared
      ? settle()
      : settlePaint(graph, node, { address, source: entry }, snapshot, settle);
    if (result) propertySourceResults.push(result);
    return propertySourceResults;
  }

  // A non-Property direct binding still observes the same reference-only
  // write gate.
  if (pureRef !== null && !enabledPaths.has(pureRef)) {
    return propertySourceResults;
  }
  if (address.sceneTarget.kind !== 'node') return propertySourceResults;
  resolveAndWriteSource(
    graph,
    nodeId,
    target,
    entry.source,
    context,
    baseFontSize,
    entry.modifier,
    entry.subField,
  );
  return propertySourceResults;
}

/**
 * Resolve one binding. A carried binding whose layer no longer takes edits
 * keeps its last value and records why; a declared one (`refusals` given) is
 * collected, and refuses the action once every declared binding is planned.
 * Planning refuses before anything is written, so nothing is half-applied.
 */
function settleUnlessUnwritable(
  doc: ValueSourceWorkspace,
  address: ConsumerAddress,
  source: ValueSource,
  refusals: DeclaredValueSourceRefusal[] | null,
  write: () => PropertySourceResult,
): PropertySourceResult | null {
  try {
    return write();
  } catch (error) {
    if (!(error instanceof EditIntentRejectedError)) throw error;
    if (refusals !== null) refusals.push({ address, error });
    else
      doc.propertySourceDiagnostics.record(
        address,
        source,
        unwritableDiagnostic(address),
      );
    return null;
  }
}

/** Why a carried binding keeps its last value: its layer refuses the write. */
function unwritableDiagnostic(address: ConsumerAddress): PropertySourceError {
  return {
    code: 'incompatible-target-shape',
    propertyTarget: propertyTargetForBindingTarget(address.bindingTarget),
    message: 'This layer no longer takes edits; the value is kept as it was.',
  };
}

/** Why a binding that resolves on a writable layer is still diagnosed: its value is out of date. */
function staleValueDiagnostic(address: ConsumerAddress): PropertySourceError {
  return {
    code: 'stale-value',
    propertyTarget: propertyTargetForBindingTarget(address.bindingTarget),
    message:
      'This layer holds an older value than its source; it updates on the next change to the source.',
  };
}

function updateCompositeDiagnostics(
  doc: ValueSourceWorkspace,
  seed: ConsumerAddress,
  source: ValueSource,
  result: PropertySourceResult,
): void {
  for (const address of doc.valueSourceIndex.getConsumersForSceneTarget(
    seed.pageId,
    seed.sceneTarget,
  )) {
    const candidate = doc.valueSourceIndex.getSource(address);
    if (
      candidate?.source !== source.source ||
      candidate.subField === undefined ||
      (seed.bindingTarget.kind === 'effect' &&
        (address.bindingTarget.kind !== 'effect' ||
          address.bindingTarget.effectKey !== seed.bindingTarget.effectKey))
    ) {
      continue;
    }
    if (result.ok || result.error.code === 'no-op')
      doc.propertySourceDiagnostics.resolve(address);
    else doc.propertySourceDiagnostics.record(address, candidate, result.error);
  }
}

/** Same Property/composite admission for durable propagation and ephemeral plans. */
export function propertySourceTargetForConsumer(
  address: ConsumerAddress,
  source: ValueSource,
  snapshot: TokenResolutionSnapshot,
) {
  const pureRef = asPureReference(source.source);
  const referencedType =
    pureRef === null ? undefined : snapshot.flatContext.get(pureRef)?.type;
  const composite =
    referencedType === undefined
      ? source.subField === undefined
        ? null
        : compositePropertySourceTargetForBinding(address.bindingTarget)
      : source.subField !== undefined
        ? (compositePropertySourceTargetForBinding(address.bindingTarget) ??
          compositePropertySourceTargetForToken(referencedType))
        : compositePropertySourceTargetForToken(referencedType);
  if (source.subField !== undefined && composite !== null) return composite;
  return source.subField === undefined &&
    isPropertySourceTarget(address.bindingTarget)
    ? address.bindingTarget
    : null;
}
