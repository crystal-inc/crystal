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

import type {
  SceneGraph,
  VariableStore,
  WorkspaceDoc,
  VariableBindingIndex,
} from '@repo/workspace';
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
  void bindingIndex satisfies VariableBindingIndex;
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

function resolveAndWriteBindings(
  store: VariableStore,
  graph: SceneGraph,
  nodeId: string,
): void {
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'variableBindings')) return;

  // Mode-overrides resolution is deferred — the new store doesn't expose
  // `getContextWithOverrides` yet. Falls back to the global context, which
  // matches the legacy behavior when no overrides are present. Per-node
  // mode override propagation is a follow-up.
  const context = store.getFlatContext() as Map<string, Variable>;
  const enabledPaths = store.getEnabledPaths();

  for (const [key, binding] of Object.entries(node.components.variableBindings.bindings)) {
    const target = parseBindingTargetKey(key);

    let resolved: ResolvedValue | undefined;
    const directlyResolvable = enabledPaths.has(binding.variablePath);

    if (directlyResolvable) {
      if (binding.subField) {
        const compositeResolved = resolveFromContext(binding.variablePath, context);
        if (compositeResolved && typeof compositeResolved === 'object' && !Array.isArray(compositeResolved)) {
          const subFieldValue = (compositeResolved as Record<string, unknown>)[binding.subField];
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
