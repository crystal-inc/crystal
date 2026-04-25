/**
 * Rename a variable and rewrite every consumer — other variables'
 * `{ref}` / `$ref` / reference-kind values AND node `variableBindings`
 * across all pages in the workspace.
 *
 * Caller is responsible for wrapping in `doc.labeledTransact(...)` so the
 * whole rewrite lands as a single undo entry. The operation performs only
 * VariableStore + SceneGraph mutations; no propagation is triggered here —
 * callsites run `propagateVariableChange(doc, touched)` after returning.
 */

import type { WorkspaceDoc } from '@repo/workspace';
import type { RemapReport } from '@repo/engine/variables';
import {
  rewriteExpression,
  rewriteRefsInTypedValue,
} from '@repo/engine/variables';

export function renameVariableWithConsumers(
  doc: WorkspaceDoc,
  setId: string,
  oldPath: string,
  newPath: string,
  opts: { updateConsumers: boolean },
): RemapReport {
  const store = doc.variableStore;
  const report: RemapReport = {
    oldPath,
    newPath,
    variablesUpdated: [],
    nodesUpdated: [],
    conflict: false,
  };

  if (oldPath === newPath) return report;

  // Step 1: move the entry. Bail on conflict.
  const { conflict } = store.renameVariable(setId, oldPath, newPath);
  if (conflict) {
    report.conflict = true;
    return report;
  }
  if (!opts.updateConsumers) return report;

  // Step 2: rewrite references in every variable (across every set).
  for (const [otherSetId, set] of store.getSets()) {
    for (const [path, variable] of Object.entries(set.variables)) {
      const nextValue = rewriteRefsInTypedValue(variable.value, oldPath, newPath);
      // Expression strings may also carry literal `$path` / `{path}` tokens —
      // `rewriteRefsInTypedValue` already handles the `kind: 'expression'`
      // case but defensively re-run on any raw expression string field.
      let changed = nextValue !== variable.value;
      let nextVariable = variable;
      if (changed) {
        nextVariable = { ...variable, value: nextValue as typeof variable.value };
      }
      // Handle bare-string expressions (rare; most live inside TypedValue).
      if (
        nextVariable.value &&
        typeof nextVariable.value === 'object' &&
        (nextVariable.value as { kind?: string }).kind === 'expression'
      ) {
        const expr = (nextVariable.value as { expr: string }).expr;
        const nextExpr = rewriteExpression(expr, oldPath, newPath);
        if (nextExpr !== expr) {
          nextVariable = {
            ...nextVariable,
            value: { ...nextVariable.value, expr: nextExpr } as typeof nextVariable.value,
          };
          changed = true;
        }
      }
      if (changed) {
        store.setVariable(otherSetId, path, nextVariable);
        report.variablesUpdated.push(path);
      }
    }
  }

  // Step 3: rewrite node bindings across all pages. Use the binding index to
  // limit the walk to nodes actually bound to oldPath.
  const affected = doc.bindingIndex.getNodesForVariable(oldPath);
  // Group by pageId so we can use one batchUpdate per page.
  const byPage = new Map<string, string[]>();
  for (const ref of affected) {
    if (!byPage.has(ref.pageId)) byPage.set(ref.pageId, []);
    byPage.get(ref.pageId)!.push(ref.nodeId);
  }
  for (const [pageId, nodeIds] of byPage) {
    const page = doc.getPage(pageId);
    if (!page) continue;
    page.sceneGraph.batchUpdate(() => {
      for (const nodeId of nodeIds) {
        const node = page.sceneGraph.getNode(nodeId);
        const bindings = node?.components.variableBindings?.bindings;
        if (!bindings) continue;
        const next: Record<string, { variablePath: string; expectedType: string; subField?: string }> = {};
        let mutated = false;
        for (const [key, binding] of Object.entries(bindings)) {
          if (binding.variablePath === oldPath) {
            next[key] = { ...binding, variablePath: newPath };
            mutated = true;
          } else {
            next[key] = binding;
          }
        }
        if (mutated) {
          page.sceneGraph.updateComponent(nodeId, 'variableBindings', { bindings: next });
          report.nodesUpdated.push(nodeId);
        }
      }
    });
  }

  return report;
}
