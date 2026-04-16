import type { Workspace } from '../../workspace/Workspace';
import { hasComponent } from '../../nodes/guards';
import { resolveFromContext, resolveValue } from '../resolution';
import { parseBindingTargetKey } from './targets';
import { writeResolvedValue } from './writeBack';
import type { SceneGraph } from '../../scene/SceneGraph';
import type { Variable } from '../types';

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

  const flatContext = variableStore.getFlatContext();

  // Batch update per page
  for (const [pageId, nodeIds] of nodesToUpdate) {
    const page = workspace.getPage(pageId);
    if (!page) continue;
    page.graph.batchUpdate(() => {
      for (const nodeId of nodeIds) {
        resolveAndWriteBindings(flatContext, page.graph, nodeId);
      }
    });
  }
}

/**
 * When themes change: rebuild flat context, re-resolve ALL bound nodes.
 * Used after setActiveVariableTheme(), theme config changes.
 */
export function propagateVariableThemeChange(workspace: Workspace): void {
  workspace.variableStore.rebuildFlatContext();
  const flatContext = workspace.variableStore.getFlatContext();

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
        resolveAndWriteBindings(flatContext, page.graph, nodeId);
      }
    });
  }
}

/**
 * Resolve all bindings on a single node and write values to properties.
 */
function resolveAndWriteBindings(
  flatContext: ReadonlyMap<string, Variable>,
  graph: SceneGraph,
  nodeId: string,
): void {
  const node = graph.getNode(nodeId);
  if (!node || !hasComponent(node, 'variableBindings')) return;

  const context = flatContext as Map<string, Variable>;

  for (const [key, binding] of Object.entries(node.components.variableBindings.bindings)) {
    const target = parseBindingTargetKey(key);

    let resolved;
    if (binding.subField) {
      // Composite sub-field: resolve composite, extract sub-field, resolve that
      const compositeResolved = resolveFromContext(binding.variablePath, context);
      if (compositeResolved && typeof compositeResolved === 'object' && !Array.isArray(compositeResolved)) {
        const subFieldValue = (compositeResolved as Record<string, any>)[binding.subField];
        if (subFieldValue !== undefined) {
          // If the sub-field value is a TypedValue (has 'kind'), resolve it
          if (typeof subFieldValue === 'object' && subFieldValue !== null && 'kind' in subFieldValue) {
            resolved = resolveValue(subFieldValue, context);
          } else {
            // Already a resolved value (from resolveComposite)
            resolved = subFieldValue;
          }
        }
      }
    } else {
      // Atomic binding: resolve directly
      resolved = resolveFromContext(binding.variablePath, context);
    }

    if (resolved !== undefined) {
      writeResolvedValue(graph, nodeId, target, resolved);
    }
  }
}
