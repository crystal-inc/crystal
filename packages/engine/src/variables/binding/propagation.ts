import type { Workspace } from '../../workspace/Workspace';
import type { VariableStore } from '../VariableStore';
import { hasComponent } from '../../nodes/guards';
import { resolveFromContext, resolveValue } from '../resolution';
import { parseBindingTargetKey } from './targets';
import { writeResolvedValue } from './writeBack';
import type { SceneGraph } from '../../scene/SceneGraph';
import type { Variable, ResolvedValue } from '../types';

/**
 * When specific variable paths change: find bound nodes and update them.
 * Used after setVariable(), removeVariable() mutations.
 */
export function propagateVariableChange(
  workspace: Workspace,
  changedPaths: Set<string>,
): void {
  const { variableStore, bindingIndex } = workspace;

  // Collect affected nodes per page
  const nodesToUpdate = new Map<string, Set<string>>();
  for (const path of changedPaths) {
    for (const ref of bindingIndex.getNodesForVariable(path)) {
      if (!nodesToUpdate.has(ref.pageId)) nodesToUpdate.set(ref.pageId, new Set());
      nodesToUpdate.get(ref.pageId)!.add(ref.nodeId);
    }
  }

  // Batch update per page
  for (const [pageId, nodeIds] of nodesToUpdate) {
    const page = workspace.getPage(pageId);
    if (!page) continue;
    page.graph.batchUpdate(() => {
      for (const nodeId of nodeIds) {
        resolveAndWriteBindings(variableStore, page.graph, nodeId);
      }
    });
  }
}

/**
 * When themes change: rebuild flat context, re-resolve ALL bound nodes.
 * Used after setActiveVariableTheme(), theme config changes.
 */
export function propagateVariableThemeChange(workspace: Workspace): void {
  const { variableStore } = workspace;
  variableStore.rebuildFlatContext();

  for (const page of workspace.getPages()) {
    const boundNodeIds: string[] = [];
    for (const [, node] of page.graph.getAllNodes()) {
      if (hasComponent(node, 'variableBindings')) {
        boundNodeIds.push(node.id);
      }
    }
    if (boundNodeIds.length === 0) continue;

    page.graph.batchUpdate(() => {
      for (const nodeId of boundNodeIds) {
        resolveAndWriteBindings(variableStore, page.graph, nodeId);
      }
    });
  }
}

/**
 * Collect theme overrides from the node and its ancestors.
 * Returns merged overrides (closest ancestor wins) or undefined if none.
 */
function collectThemeOverrides(
  graph: SceneGraph,
  nodeId: string,
): Record<string, string> | undefined {
  let merged: Record<string, string> | undefined;

  // Walk ancestors from farthest to closest (so closest override wins)
  const ancestors = graph.getAncestors(nodeId);
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const ancestor = ancestors[i];
    if (ancestor?.components.variableThemeOverrides) {
      if (!merged) merged = {};
      Object.assign(merged, ancestor.components.variableThemeOverrides.overrides);
    }
  }

  // Check the node itself
  const node = graph.getNode(nodeId);
  if (node?.components.variableThemeOverrides) {
    if (!merged) merged = {};
    Object.assign(merged, node.components.variableThemeOverrides.overrides);
  }

  return merged;
}

/**
 * Resolve all bindings on a single node and write values to properties.
 * Respects per-node theme overrides from VariableThemeOverridesComponent.
 */
function resolveAndWriteBindings(
  store: VariableStore,
  graph: SceneGraph,
  nodeId: string,
): void {
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'variableBindings')) return;

  // Determine resolution context: use overrides if any ancestor has them
  const overrides = collectThemeOverrides(graph, nodeId);
  const context = overrides
    ? buildOverrideContext(store, overrides)
    : store.getFlatContext() as Map<string, Variable>;

  for (const [key, binding] of Object.entries(node.components.variableBindings.bindings)) {
    const target = parseBindingTargetKey(key);

    let resolved: ResolvedValue | undefined;
    if (binding.subField) {
      // Composite sub-field: resolve composite, extract sub-field
      const compositeResolved = resolveFromContext(binding.variablePath, context);
      if (compositeResolved && typeof compositeResolved === 'object' && !Array.isArray(compositeResolved)) {
        const subFieldValue = (compositeResolved as Record<string, unknown>)[binding.subField];
        if (subFieldValue !== undefined) {
          if (typeof subFieldValue === 'object' && subFieldValue !== null && 'kind' in subFieldValue) {
            resolved = resolveValue(subFieldValue as any, context);
          } else {
            resolved = subFieldValue as ResolvedValue;
          }
        }
      }
    } else {
      resolved = resolveFromContext(binding.variablePath, context);
    }

    if (resolved !== undefined) {
      writeResolvedValue(graph, nodeId, target, resolved);
    }
  }
}

/** Build a flat resolution context with per-node theme overrides applied. Cached in VariableStore. */
function buildOverrideContext(
  store: VariableStore,
  overrides: Record<string, string>,
): Map<string, Variable> {
  return store.getContextWithOverrides(overrides);
}
