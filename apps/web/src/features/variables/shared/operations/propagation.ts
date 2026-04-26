/**
 * Re-resolve bound node properties when variables or modes change.
 *
 * In the legacy (engine-owned) Workspace the equivalent helpers were
 * `propagateVariableChange` / `propagateVariableModeChange`. They've been
 * lifted into the web app here because the new `@repo/workspace` keeps its
 * BindingIndex and VariableStore separate from the SceneGraph write path —
 * so the "when variables change, walk bound nodes and rewrite their
 * properties" composition is a consumer concern.
 */

import type { SceneGraph } from '@repo/engine/scene';
import type { VariableStore } from '@repo/engine/variables';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  parseBindingTargetKey,
  writeResolvedValue,
  resolveFromContext,
  resolveValue,
  isTypedValue,
  type ResolvedValue,
  type Variable,
} from '@repo/engine/variables';
import { hasComponent } from '@repo/engine/nodes';

/** Returns the bound subtree nodes affected by the given variable path changes. */
export function propagateVariableChange(
  doc: WorkspaceDoc,
  changedPaths: Set<string>,
): void {
  const { variableStore, bindingIndex } = doc;

  // Collect affected nodes per page
  const nodesToUpdate = new Map<string, Set<string>>();
  for (const path of changedPaths) {
    for (const ref of bindingIndex.getNodesForVariable(path)) {
      if (!nodesToUpdate.has(ref.pageId)) nodesToUpdate.set(ref.pageId, new Set());
      nodesToUpdate.get(ref.pageId)!.add(ref.nodeId);
    }
  }

  for (const [pageId, nodeIds] of nodesToUpdate) {
    const page = doc.getPage(pageId);
    if (!page) continue;
    page.sceneGraph.batchUpdate(() => {
      for (const nodeId of nodeIds) {
        resolveAndWriteBindings(variableStore, page.sceneGraph, nodeId);
      }
    });
  }
}

/** Rebuild every bound property on every page. Use after mode switches. */
export function propagateVariableModeChange(doc: WorkspaceDoc): void {
  const { variableStore } = doc;
  for (const page of doc.getPages()) {
    const boundNodeIds: string[] = [];
    for (const [, node] of page.sceneGraph.getAllNodes()) {
      if (hasComponent(node, 'variableBindings')) {
        boundNodeIds.push(node.id);
      }
    }
    if (boundNodeIds.length === 0) continue;
    page.sceneGraph.batchUpdate(() => {
      for (const nodeId of boundNodeIds) {
        resolveAndWriteBindings(variableStore, page.sceneGraph, nodeId);
      }
    });
  }
}

/**
 * Walk up from `nodeId` through the graph and merge every ancestor's
 * `variableModeOverrides.overrides` map (nearest ancestor wins per
 * collection). Returns `null` when no ancestor has overrides — callers
 * should fall back to the global flat context in that case.
 */
function collectModeOverrides(graph: SceneGraph, nodeId: string): Record<string, string> | null {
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

function resolveAndWriteBindings(
  store: VariableStore,
  graph: SceneGraph,
  nodeId: string,
): void {
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'variableBindings')) return;

  // If any ancestor (or this node) carries `variableModeOverrides`, resolve
  // with a per-node context that layers those overrides over the global
  // active modes. Otherwise the cheap cached global context is fine.
  const overrides = collectModeOverrides(graph, nodeId);
  let context: Map<string, Variable>;
  let enabledPaths: ReadonlySet<string>;
  if (overrides) {
    const scoped = store.getContextWithOverrides(overrides);
    context = scoped.flatContext as Map<string, Variable>;
    enabledPaths = scoped.enabledPaths;
  } else {
    context = store.getFlatContext() as Map<string, Variable>;
    enabledPaths = store.getEnabledPaths();
  }

  for (const [key, binding] of Object.entries(node.components.variableBindings.bindings)) {
    const target = parseBindingTargetKey(key);

    let resolved: ResolvedValue | undefined;
    const directlyResolvable = enabledPaths.has(binding.variablePath);

    if (directlyResolvable) {
      if (binding.subField) {
        const compositeResolved = resolveFromContext(binding.variablePath, context);
        if (compositeResolved && typeof compositeResolved === 'object' && !Array.isArray(compositeResolved)) {
          const subFieldValue = (compositeResolved as unknown as Record<string, unknown>)[binding.subField];
          if (subFieldValue !== undefined) {
            if (isTypedValue(subFieldValue)) {
              resolved = resolveValue(subFieldValue, context);
            } else {
              resolved = subFieldValue as ResolvedValue;
            }
          }
        }
      } else {
        resolved = resolveFromContext(binding.variablePath, context);
      }
    }

    if (resolved !== undefined) {
      writeResolvedValue(graph, nodeId, target, resolved);
    }
  }
}
