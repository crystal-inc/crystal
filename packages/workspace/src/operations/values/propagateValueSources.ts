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

import type { SceneGraphLike } from '@repo/engine/scene';
import {
  compositePropertySourceTargetForToken,
  isPropertySourceTarget,
  type PropertySourceResult,
} from '@repo/engine/tokens';
import {
  parseBindingTargetKey,
  resolveAndWriteSource,
  asPureReference,
  type VariablePreviewOwner,
  type VariableStore,
} from '@repo/engine/variables';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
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

  // Collect affected nodes per page.
  const nodesToUpdate = new Map<string, Set<string>>();
  for (const path of affectedPaths) {
    for (const ref of valueSourceIndex.getNodesForVariable(path)) {
      let set = nodesToUpdate.get(ref.pageId);
      if (!set) {
        set = new Set();
        nodesToUpdate.set(ref.pageId, set);
      }
      set.add(ref.nodeId);
    }
  }

  for (const [pageId, nodeIds] of nodesToUpdate) {
    if (!doc.getPage(pageId)) continue;
    const graph = mutation.scene(pageId);
    graph.batchUpdate(() => {
      for (const nodeId of nodeIds) {
        propertySourceResults.push(
          ...resolveAndWriteNode(
            doc,
            mutation,
            pageId,
            variableStore,
            graph,
            nodeId,
            options,
          ),
        );
      }
    });
  }
  return propertySourceResults;
}

/**
 * Re-resolve every value source on every page. Use after a mode switch, where
 * any bound node may resolve differently even though no individual variable
 * path was edited.
 */
export function propagateAllValueSources(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  options: ValueSourcePropagationOptions = {},
): readonly PropertySourceResult[] {
  const { variableStore } = doc;
  const propertySourceResults: PropertySourceResult[] = [];
  for (const page of doc.getPages()) {
    const graph = mutation.scene(page.id);
    const boundNodeIds: string[] = [];
    for (const [, node] of graph.getAllNodes()) {
      if (node.components.valueSources) {
        boundNodeIds.push(node.id);
      }
    }
    if (boundNodeIds.length === 0) continue;
    graph.batchUpdate(() => {
      for (const nodeId of boundNodeIds) {
        propertySourceResults.push(
          ...resolveAndWriteNode(
            doc,
            mutation,
            page.id,
            variableStore,
            graph,
            nodeId,
            options,
          ),
        );
      }
    });
  }
  return propertySourceResults;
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

function resolveAndWriteNode(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  pageId: string,
  store: VariableStore,
  graph: SceneGraphLike,
  nodeId: string,
  options: ValueSourcePropagationOptions,
): readonly PropertySourceResult[] {
  const node = graph.getNode(nodeId);
  if (!node || !node.components.valueSources) return [];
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
  const preparedComposites = new Set<string>();

  for (const [key, entry] of Object.entries(
    node.components.valueSources.sources,
  )) {
    // Isolate per-entry failures: a malformed targetKey (parseBindingTargetKey
    // throws) or a type-mismatched composite part (a narrow* throws inside
    // writeResolvedValue) must not abort this node's OTHER entries — nor, since
    // this runs inside a page-wide batchUpdate, every OTHER node on the page.
    // The clear path already guards the same way (safeParse). The component
    // keeps its prior resolved value when an entry can't be applied.
    try {
      const target = parseBindingTargetKey(key);
      const pureRef = asPureReference(entry.source);
      const referencedType =
        pureRef === null ? undefined : context.get(pureRef)?.type;
      const compositeTarget =
        referencedType === undefined
          ? null
          : compositePropertySourceTargetForToken(referencedType);
      if (entry.subField !== undefined && compositeTarget !== null) {
        if (pureRef !== null && !enabledPaths.has(pureRef)) continue;
        const compositeKey = `${entry.source}:${compositeTarget.property}`;
        if (!preparedComposites.has(compositeKey)) {
          preparedComposites.add(compositeKey);
          propertySourceResults.push(
            setPropertySource(doc, mutation, {
              pageId,
              sceneTarget: { kind: 'node', nodeId },
              bindingTarget: compositeTarget,
              authoredSource: entry.source,
              tokenSnapshot: {
                values: new Map(
                  [...context].map(([path, variable]) => [
                    path,
                    variable.value,
                  ]),
                ),
              },
              ...(entry.modifier === undefined
                ? {}
                : { modifier: entry.modifier }),
            }),
          );
        }
        continue;
      }
      if (isPropertySourceTarget(target) && entry.subField === undefined) {
        propertySourceResults.push(
          setPropertySource(doc, mutation, {
            pageId,
            sceneTarget: { kind: 'node', nodeId },
            bindingTarget: target,
            authoredSource: entry.source,
            tokenSnapshot: {
              values: new Map(
                [...context].map(([path, variable]) => [path, variable.value]),
              ),
            },
            ...(entry.modifier === undefined
              ? {}
              : { modifier: entry.modifier }),
          }),
        );
        continue;
      }

      // Preserve the original `enabledPaths` write-gate for legacy direct
      // bindings: a source that is a pure reference to a path coming from a
      // `'source'`-status set is referenceable-but-not-applicable. The numeric
      // contract runs before this gate so a removed Token returns its canonical
      // preparation error while retaining the last materialized value.
      if (pureRef !== null && !enabledPaths.has(pureRef)) continue;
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
    } catch {
      // skip the unresolvable entry
    }
  }
  return propertySourceResults;
}
