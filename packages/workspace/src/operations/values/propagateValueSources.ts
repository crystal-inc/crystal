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
 * This is pure doc / index / store / graph orchestration — no React, no editor
 * state. It lives in `@repo/workspace` because it composes the
 * `ValueSourceIndex`, the `TokenStore`, and each page's `SceneGraph` write
 * path, all of which are workspace-owned.
 *
 * The inner resolve uses the engine's direct, unit-faithful
 * `resolveAndWriteSource` (atomic path keeps the literal's unit until the
 * single narrow inside `writeResolvedValue`; composite path picks `subField`).
 */

import { resolveSceneTarget, type SceneGraphLike } from '@repo/engine/scene';
import type { ValueSource } from '@repo/engine/nodes';
import {
  compositePropertySourceTargetForBinding,
  compositePropertySourceTargetForToken,
  findReferences,
  isPropertySourceTarget,
  preparePropertySource,
  resolvePropertySourceNode,
  type PropertySourceResult,
  resolveAndWriteSource,
  asPureReference,
  type TokenPreviewOwner,
  type TokenPreviewSelection,
  type TokenResolutionSnapshot,
  type TokenStore,
  type TokenValue,
} from '@repo/engine/tokens';
import { compositeSourceKey } from './compositeSourceKey';
import type { ValueSourceWorkspace } from '../../design-document/WorkspaceSceneView';
import {
  consumerAddressKey,
  type ConsumerAddress,
} from '../../indexes/ValueSourceIndex';
import type { WorkspaceMutationContext } from '../../mutations/WorkspaceMutationContext';
import { writeInSlices, type SliceWriter, type WriteSlices } from '../writeInSlices';
import { setPropertySource } from './setPropertySource';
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

export type ValueSourceResolutionSnapshot = ReadonlyMap<string, string>;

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
  return propagateConsumerValueSources(doc, mutation, consumersForChangedPaths(doc, changedPaths, options), options);
}

export function consumersForChangedPaths(
  doc: ValueSourceWorkspace,
  changedPaths: Set<string>,
  options: ValueSourcePropagationOptions = {},
): ConsumerAddress[] {
  // Removed Tokens are absent from the dependency index; settle their direct consumers too.
  const paths = new Set([...changedPaths, ...doc.tokenStore.getAffectedTokenPaths(changedPaths, options)]);
  return Array.from(paths).flatMap((path) => [...doc.valueSourceIndex.getConsumersForToken(path)]);
}

/**
 * Re-resolve every indexed consumer. Use after a mode or environment switch,
 * where any authored source may resolve differently even without a changed
 * Token path. This walks the reverse index, never the document graph.
 */
export function propagateAllValueSources(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  return propagateConsumerValueSources(doc, mutation, doc.valueSourceIndex.getAllConsumers(), options);
}

/** Settle only the authored slots touched by an external document write. */
export function propagateConsumerValueSources(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  consumers: readonly ConsumerAddress[],
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  const work = prepareConsumerPropagation(doc, mutation, consumers, options);
  work.writeSlice(() => true);
  return work.results;
}

/** Resolve complete bindings in batches while keeping the caller's atomic action open. */
export async function propagateConsumerValueSourcesInSlices(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  consumers: readonly ConsumerAddress[],
  slices: WriteSlices,
): Promise<readonly PropertySourceResult[]> {
  const work = prepareConsumerPropagation(doc, mutation, consumers, {});
  await writeInSlices(slices, work.writeSlice);
  return work.results;
}

function prepareConsumerPropagation(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  consumers: readonly ConsumerAddress[],
  options: ValueSourcePropagationOptions,
): { results: PropertySourceResult[]; writeSlice: SliceWriter } {
  const consumersByPage = new Map<string, Map<string, ConsumerAddress>>();
  for (const address of consumers) {
    const page = consumersByPage.get(address.pageId);
    const key = consumerAddressKey(address);
    if (page) page.set(key, address);
    else consumersByPage.set(address.pageId, new Map([[key, address]]));
  }

  const results: PropertySourceResult[] = [];
  function* pageWriters(): Generator<SliceWriter, void, void> {
    for (const [pageId, page] of consumersByPage) {
      if (!doc.getPage(pageId)) continue;
      const graph = mutation.scene(pageId);
      const preparedComposites = new Set<string>();
      const resolvedConsumers: ConsumerAddress[] = [];
      const addresses = page.values();
      let next = addresses.next();
      yield (more) => {
        graph.batchUpdate(() => {
          while (!next.done) {
            const address = next.value;
            const resolved = resolveAndWriteConsumer(
              doc, mutation, doc.tokenStore, graph, address, preparedComposites, options,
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
      return !current.done;
    },
  };
}

/** Capture only the Token dependency state visible at each indexed consumer. */
export function captureValueSourceResolutions(
  doc: ValueSourceWorkspace,
  options: ValueSourcePropagationOptions = {},
): ValueSourceResolutionSnapshot {
  const captured = new Map<string, string>();
  for (const address of doc.valueSourceIndex.getAllConsumers()) {
    const source = doc.valueSourceIndex.getSource(address);
    if (!source) continue;
    const snapshot = getNodeAwareResolutionSnapshot(
      doc,
      address.pageId,
      address.sceneTarget,
      options,
    );
    captured.set(
      consumerAddressKey(address),
      consumerResolutionFingerprint(source, snapshot),
    );
  }
  return captured;
}

/** Re-resolve precisely the consumers whose effective Theme dependency state changed. */
export function propagateChangedValueSources(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  before: ValueSourceResolutionSnapshot,
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  return propagateConsumerValueSources(doc, mutation, consumersForChangedContext(doc, before, options), options);
}

export function consumersForChangedContext(
  doc: ValueSourceWorkspace,
  before: ValueSourceResolutionSnapshot,
  options: ValueSourcePropagationOptions = {},
): ConsumerAddress[] {
  return doc.valueSourceIndex.getAllConsumers().filter((address) => {
    const source = doc.valueSourceIndex.getSource(address);
    if (!source) return false;
    const key = consumerAddressKey(address);
    if (!before.has(key)) return true;
    const snapshot = getNodeAwareResolutionSnapshot(doc, address.pageId, address.sceneTarget, options);
    return before.get(key) !== consumerResolutionFingerprint(source, snapshot);
  });
}

function consumerResolutionFingerprint(
  source: ValueSource,
  snapshot: TokenResolutionSnapshot,
): string {
  const dependencies: unknown[] = [];
  const visited = new Set<string>();
  const visit = (path: string): void => {
    if (visited.has(path)) return;
    visited.add(path);
    const token = snapshot.flatContext.get(path);
    dependencies.push([
      path,
      snapshot.enabledPaths.has(path),
      token?.type ?? null,
      token?.value ?? null,
    ]);
    if (!token) return;
    for (const reference of referencesInTokenValue(token.value))
      visit(reference);
  };
  for (const reference of findReferences(source.source)) visit(reference);
  if (source.modifier) {
    for (const value of Object.values(source.modifier)) {
      if (typeof value === 'string') {
        for (const reference of findReferences(value)) visit(reference);
      }
    }
  }
  return JSON.stringify(dependencies);
}

function referencesInTokenValue(value: TokenValue): readonly string[] {
  const references: string[] = [];
  const visit = (candidate: unknown): void => {
    if (typeof candidate === 'string') {
      references.push(...findReferences(candidate));
      return;
    }
    if (Array.isArray(candidate)) {
      for (const item of candidate) visit(item);
      return;
    }
    if (candidate && typeof candidate === 'object') {
      for (const item of Object.values(candidate)) visit(item);
    }
  };
  visit(value);
  return references;
}

/**
 * Recompute runtime-only Property diagnostics after undo/redo changes Token
 * participation or cascade order. This is deliberately read-only: Yjs has
 * already restored every persisted Set and Property value, while diagnostics
 * live outside history and must be derived again from the exact consumer
 * index through the same canonical Property preparation pipeline.
 */
export function reconcileAllPropertySourceDiagnostics(doc: ValueSourceWorkspace): void {
  const store = doc.tokenStore;
  for (const address of doc.valueSourceIndex.getAllConsumers()) {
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
      ...(currentNode ? { currentNode } : {}),
      ...(source.modifier === undefined ? {} : { modifier: source.modifier }),
    });
    if (result.ok) doc.propertySourceDiagnostics.resolve(address);
    else doc.propertySourceDiagnostics.record(address, source, result.error);
  }
}

/**
 * Walk up from `nodeId` through the graph and merge every ancestor's
 * `themeOverrides.overrides` map (nearest ancestor wins per
 * collection). Returns `null` when no ancestor has overrides — callers
 * should fall back to the global flat context in that case.
 *
 * Ported verbatim from the former client propagation helper — the
 * `themeOverrides` component is unchanged.
 */
function resolveAndWriteConsumer(
  doc: ValueSourceWorkspace,
  mutation: WorkspaceMutationContext,
  store: TokenStore,
  graph: SceneGraphLike,
  address: ConsumerAddress,
  preparedComposites: Set<string>,
  options: ValueSourcePropagationOptions,
): readonly PropertySourceResult[] {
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
    const compositeKey = compositeSourceKey(address, entry.source, compositeTarget);
    if (!preparedComposites.has(compositeKey)) {
      preparedComposites.add(compositeKey);
      const result = setPropertySource(doc, mutation, {
        pageId,
        sceneTarget: address.sceneTarget,
        bindingTarget: compositeTarget,
        preserveOverrides: true,
        authoredSource: entry.source,
        tokenSnapshot: toPropertySourceTokenSnapshot(snapshot),
        ...(entry.modifier === undefined ? {} : { modifier: entry.modifier }),
      });
      propertySourceResults.push(result);
      updateCompositeDiagnostics(doc, address, entry, result);
    }
    return propertySourceResults;
  }
  if (propertyTarget && compositeTarget === null) {
    propertySourceResults.push(
      setPropertySource(doc, mutation, {
        pageId,
        sceneTarget: address.sceneTarget,
        bindingTarget: propertyTarget!,
        authoredSource: entry.source,
        tokenSnapshot: toPropertySourceTokenSnapshot(snapshot),
        ...(entry.modifier === undefined ? {} : { modifier: entry.modifier }),
      }),
    );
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
    if (result.ok || result.error.code === 'no-op') doc.propertySourceDiagnostics.resolve(address);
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
