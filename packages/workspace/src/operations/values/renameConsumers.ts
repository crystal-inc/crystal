/**
 * Rename a variable and rewrite every consumer — other variables'
 * `{ref}` / `$ref` / reference-kind values AND node `valueSources`
 * across all pages in the workspace.
 *
 * Caller is responsible for wrapping in `doc.atomic(...)` so the
 * whole rewrite lands as a single undo entry. The operation performs only
 * VariableStore + SceneGraph mutations; no propagation is triggered here —
 * callsites run `propagateValueSources(doc, touched)` after returning.
 *
 * Pure doc / store / graph orchestration: no React, no editor state.
 */

import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { ValueSource } from '@repo/engine/nodes';
import type { RemapReport } from '@repo/engine/variables';
import {
  rewriteRefsInVariableValue,
  replaceReference,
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
      const nextValue = rewriteRefsInVariableValue(variable.value, oldPath, newPath);
      if (nextValue !== variable.value) {
        store.setVariable(otherSetId, path, { ...variable, value: nextValue });
        report.variablesUpdated.push(path);
      }
    }
  }

  // Step 3: rewrite node value sources across all pages. Use the value-source
  // index to limit the walk to nodes whose sources actually reference oldPath.
  const affected = doc.valueSourceIndex.getNodesForVariable(oldPath);
  // Group by pageId so we can use one batchUpdate per page.
  const byPage = new Map<string, string[]>();
  for (const ref of affected) {
    let ids = byPage.get(ref.pageId);
    if (!ids) {
      ids = [];
      byPage.set(ref.pageId, ids);
    }
    ids.push(ref.nodeId);
  }
  for (const [pageId, nodeIds] of byPage) {
    const page = doc.getPage(pageId);
    if (!page) continue;
    page.sceneGraph.batchUpdate(() => {
      for (const nodeId of nodeIds) {
        const node = page.sceneGraph.getNode(nodeId);
        const sources = node?.components.valueSources?.sources;
        if (!sources) continue;
        const next: Record<string, ValueSource> = {};
        let mutated = false;
        for (const [key, entry] of Object.entries(sources)) {
          const nextSource = replaceReference(entry.source, oldPath, newPath);
          if (nextSource !== entry.source) {
            next[key] = { ...entry, source: nextSource };
            mutated = true;
          } else {
            next[key] = entry;
          }
        }
        if (mutated) {
          page.sceneGraph.updateComponent(nodeId, 'valueSources', { sources: next });
          report.nodesUpdated.push(nodeId);
        }
      }
    });
  }

  return report;
}
