/**
 * Re-resolve bound node properties when variables or modes change.
 *
 * A node carries a `valueSources.sources` bag: each entry maps a targetKey
 * (e.g. `"transform:width"`, `"text:fontSize"`) to a `ValueSource`
 * (`{ source, subField?, modifier? }`). The source string may reference 0..n
 * variables; when those variables (or the active mode) change we walk every
 * affected node and re-run `resolveAndWriteSource` per entry so the cached
 * component value tracks the new resolution.
 *
 * This is pure doc / index / store / graph orchestration — no React, no editor
 * state. It lives in `@repo/workspace` because it composes the
 * `ValueSourceIndex`, the `VariableStore`, and each page's `SceneGraph` write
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
  isPropertySourceTarget,
  preparePropertySource,
  propertyContractForSourceTarget,
  type PropertySourceResult,
} from '@repo/engine/tokens';
import {
  resolveAndWriteSource,
  asPureReference,
  type VariablePreviewOwner,
  type VariableStore,
} from '@repo/engine/variables';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import {
  consumerAddressKey,
  type ConsumerAddress,
} from '../../indexes/ValueSourceIndex';
import type { WorkspaceMutationContext } from '../../mutations/WorkspaceMutationContext';
import { setPropertySource } from './setPropertySource';

export interface ValueSourcePropagationOptions {
  readonly excludePreviewOwner?: VariablePreviewOwner;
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
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  changedPaths: Set<string>,
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  const { variableStore, valueSourceIndex } = doc;
  // A removed Token no longer exists in the dependency index, but its direct
  // consumers still need one final preparation attempt so they receive the
  // canonical missing-source error and retain their last materialized value.
  const affectedPaths = new Set([
    ...changedPaths,
    ...variableStore.getAffectedVariablePaths(changedPaths),
  ]);
  const propertySourceResults: PropertySourceResult[] = [];

  // Snapshot exact consumers before writes mutate the live reverse index.
  const consumersToUpdate = new Map<string, Map<string, ConsumerAddress>>();
  for (const path of affectedPaths) {
    for (const address of valueSourceIndex.getConsumersForVariable(path)) {
      let consumers = consumersToUpdate.get(address.pageId);
      if (!consumers) {
        consumers = new Map();
        consumersToUpdate.set(address.pageId, consumers);
      }
      consumers.set(consumerAddressKey(address), address);
    }
  }

  for (const [pageId, consumers] of consumersToUpdate) {
    if (!doc.getPage(pageId)) continue;
    const graph = mutation.scene(pageId);
    const preparedComposites = new Set<string>();
    graph.batchUpdate(() => {
      for (const address of consumers.values()) {
        propertySourceResults.push(
          ...resolveAndWriteConsumer(
            doc,
            mutation,
            variableStore,
            graph,
            address,
            preparedComposites,
            options,
          ),
        );
      }
    });
  }
  return propertySourceResults;
}

/**
 * Re-resolve every indexed consumer. Use after a mode or environment switch,
 * where any authored source may resolve differently even without a changed
 * Token path. This walks the reverse index, never the document graph.
 */
export function propagateAllValueSources(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  const { variableStore } = doc;
  const propertySourceResults: PropertySourceResult[] = [];
  const consumersByPage = new Map<string, ConsumerAddress[]>();
  for (const address of doc.valueSourceIndex.getAllConsumers()) {
    const consumers = consumersByPage.get(address.pageId);
    if (consumers) consumers.push(address);
    else consumersByPage.set(address.pageId, [address]);
  }
  for (const [pageId, consumers] of consumersByPage) {
    if (!doc.getPage(pageId)) continue;
    const graph = mutation.scene(pageId);
    const preparedComposites = new Set<string>();
    graph.batchUpdate(() => {
      for (const address of consumers) {
        propertySourceResults.push(
          ...resolveAndWriteConsumer(
            doc,
            mutation,
            variableStore,
            graph,
            address,
            preparedComposites,
            options,
          ),
        );
      }
    });
  }
  return propertySourceResults;
}

/**
 * Recompute runtime-only Property diagnostics after undo/redo changes Token
 * participation or cascade order. This is deliberately read-only: Yjs has
 * already restored every persisted Set and Property value, while diagnostics
 * live outside history and must be derived again from the exact consumer
 * index through the same canonical Property preparation pipeline.
 */
export function reconcileAllPropertySourceDiagnostics(doc: WorkspaceDoc): void {
  const store = doc.variableStore;
  for (const address of doc.valueSourceIndex.getAllConsumers()) {
    const page = doc.getPage(address.pageId);
    const source = doc.valueSourceIndex.getSource(address);
    if (!page || !source) continue;
    const nodeId =
      address.sceneTarget.kind === 'node'
        ? address.sceneTarget.nodeId
        : address.sceneTarget.instanceId;
    const overrides = collectModeOverrides(page.sceneGraph, nodeId);
    const snapshot = store.getResolutionSnapshot(
      overrides ? { modeOverrides: overrides } : {},
    );
    const pureRef = asPureReference(source.source);
    const referencedType =
      pureRef === null ? undefined : snapshot.flatContext.get(pureRef)?.type;
    const compositeTarget =
      source.subField === undefined
        ? null
        : referencedType === undefined
          ? compositePropertySourceTargetForBinding(address.bindingTarget)
          : compositePropertySourceTargetForToken(referencedType);
    const propertyTarget =
      compositeTarget ??
      (isPropertySourceTarget(address.bindingTarget)
        ? address.bindingTarget
        : null);
    if (!propertyTarget) {
      doc.propertySourceDiagnostics.resolve(address);
      continue;
    }
    if (
      pureRef !== null &&
      snapshot.flatContext.has(pureRef) &&
      !snapshot.enabledPaths.has(pureRef)
    ) {
      const failure = referenceOnlyFailure(
        propertyContractForSourceTarget(propertyTarget).property,
        pureRef,
      );
      doc.propertySourceDiagnostics.record(address, source, failure.error);
      continue;
    }
    const currentNode = resolveSceneTarget({
      pageId: address.pageId,
      graph: page.sceneGraph,
      components: doc.componentIndex,
      target: address.sceneTarget,
    })?.node;
    const result = preparePropertySource({
      sceneTarget: address.sceneTarget,
      bindingTarget: propertyTarget,
      authoredSource: source.source,
      tokenSnapshot: {
        values: new Map(
          [...snapshot.flatContext].map(([path, variable]) => [
            path,
            variable.value,
          ]),
        ),
      },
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
 * `variableModeOverrides.overrides` map (nearest ancestor wins per
 * collection). Returns `null` when no ancestor has overrides — callers
 * should fall back to the global flat context in that case.
 *
 * Ported verbatim from the former client propagation helper — the
 * `variableModeOverrides` component is unchanged.
 */
function collectModeOverrides(
  graph: SceneGraphLike,
  nodeId: string,
): Record<string, string> | null {
  let merged: Record<string, string> | null = null;
  let currentId: string | null = nodeId;
  while (currentId) {
    const node = graph.getNode(currentId);
    if (!node) break;
    const ov = node.components.variableModeOverrides?.overrides;
    if (ov) {
      if (!merged) merged = {};
      // Nearest wins: only set keys not already present from a closer ancestor.
      for (const [collectionId, modeId] of Object.entries(ov)) {
        if (!(collectionId in merged)) merged[collectionId] = modeId;
      }
    }
    currentId = node.parentId;
  }
  return merged;
}

function resolveAndWriteConsumer(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  store: VariableStore,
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

  // If any ancestor (or this node) carries `variableModeOverrides`, resolve
  // with a per-node context that layers those overrides over the global
  // active modes. Otherwise the cheap cached global context is fine.
  const overrides = collectModeOverrides(graph, nodeId);
  const snapshot = store.getResolutionSnapshot({
    ...options,
    ...(overrides ? { modeOverrides: overrides } : {}),
  });
  const { flatContext: context, enabledPaths } = snapshot;
  const baseFontSize = store.getBaseFontSize();
  const target = address.bindingTarget;
  const pureRef = asPureReference(entry.source);
  const referencedType =
    pureRef === null ? undefined : context.get(pureRef)?.type;
  const compositeTarget =
    referencedType === undefined
      ? entry.subField === undefined
        ? null
        : compositePropertySourceTargetForBinding(target)
      : compositePropertySourceTargetForToken(referencedType);
  if (entry.subField !== undefined && compositeTarget !== null) {
    if (
      pureRef !== null &&
      context.has(pureRef) &&
      !enabledPaths.has(pureRef)
    ) {
      const result = referenceOnlyFailure(compositeTarget.property, pureRef);
      updateCompositeDiagnostics(doc, address, entry, result);
      return [result];
    }
    const compositeKey = JSON.stringify([
      pageId,
      address.sceneTarget,
      entry.source,
      compositeTarget.property,
    ]);
    if (!preparedComposites.has(compositeKey)) {
      preparedComposites.add(compositeKey);
      const result = setPropertySource(doc, mutation, {
        pageId,
        sceneTarget: address.sceneTarget,
        bindingTarget: compositeTarget,
        authoredSource: entry.source,
        tokenSnapshot: {
          values: new Map(
            [...context].map(([path, variable]) => [path, variable.value]),
          ),
        },
        ...(entry.modifier === undefined ? {} : { modifier: entry.modifier }),
      });
      propertySourceResults.push(result);
      updateCompositeDiagnostics(doc, address, entry, result);
    }
    return propertySourceResults;
  }
  if (isPropertySourceTarget(target) && entry.subField === undefined) {
    if (
      pureRef !== null &&
      context.has(pureRef) &&
      !enabledPaths.has(pureRef)
    ) {
      const result = referenceOnlyFailure(
        propertyContractForSourceTarget(target).property,
        pureRef,
      );
      doc.propertySourceDiagnostics.record(address, entry, result.error);
      return [result];
    }
    propertySourceResults.push(
      setPropertySource(doc, mutation, {
        pageId,
        sceneTarget: address.sceneTarget,
        bindingTarget: target,
        authoredSource: entry.source,
        tokenSnapshot: {
          values: new Map(
            [...context].map(([path, variable]) => [path, variable.value]),
          ),
        },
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
  doc: WorkspaceDoc,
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
      candidate.subField === undefined
    ) {
      continue;
    }
    if (result.ok) doc.propertySourceDiagnostics.resolve(address);
    else doc.propertySourceDiagnostics.record(address, candidate, result.error);
  }
}

function referenceOnlyFailure(
  propertyTarget: ReturnType<
    typeof propertyContractForSourceTarget
  >['property'],
  path: string,
): Extract<PropertySourceResult, { readonly ok: false }> {
  return {
    ok: false,
    error: {
      code: 'reference-only',
      propertyTarget,
      message: `Token '${path}' belongs to a reference-only Set`,
    },
  };
}
