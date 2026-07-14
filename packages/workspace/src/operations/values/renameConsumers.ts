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
import * as Y from 'yjs';
import {
  rewriteRefsInVariableValue,
  replaceReference,
  type RemapReport,
  type VariableId,
} from '@repo/engine/variables';

export function renameVariableWithConsumers(
  doc: WorkspaceDoc,
  variableId: VariableId,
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

  const renamePreflight = store.preflightVariableRename(variableId, oldPath, newPath);
  if (!renamePreflight.ok) {
    report.conflict = true;
    return report;
  }

  const variableWrites: Array<{
    setId: string;
    variableId: VariableId;
    variable: Parameters<typeof store.setVariable>[2];
    reportPath: string;
  }> = [];
  if (opts.updateConsumers) {
    for (const [otherSetId, set] of store.getSets()) {
      for (const variable of Object.values(set.variables)) {
        const path = variable.path ?? variable.name;
        const nextValue = rewriteRefsInVariableValue(variable.value, oldPath, newPath);
        if (nextValue !== variable.value) {
          if (!variable.id) throw new Error(`MissingVariableId: ${otherSetId}/${path}`);
          // Apply a self-reference value rewrite at its current path before
          // the planned rename. Store shadows intentionally stay at their
          // pre-transaction state until the outer Yjs transaction completes.
          const nextPath = variable.id === variableId ? oldPath : path;
          const nextVariable = { ...variable, path: nextPath, value: nextValue };
          const writePreflight = store.preflightVariableWrite(
            otherSetId,
            variable.id,
            nextVariable,
          );
          if (!writePreflight.ok) {
            report.conflict = true;
            return report;
          }
          variableWrites.push({
            setId: otherSetId,
            variableId: variable.id,
            variable: nextVariable,
            reportPath: variable.id === variableId ? newPath : path,
          });
        }
      }
    }
  }

  const nodeWrites: Array<{
    pageId: string;
    nodeId: string;
    sources: Record<string, ValueSource>;
  }> = [];
  if (opts.updateConsumers) {
    const affected = doc.valueSourceIndex.getNodesForVariable(oldPath);
    for (const { pageId, nodeId } of affected) {
      const sources = doc.getPage(pageId)?.sceneGraph.getNode(nodeId)?.components.valueSources?.sources;
      if (!sources) continue;
      const next: Record<string, ValueSource> = {};
      let mutated = false;
      for (const [key, entry] of Object.entries(sources)) {
        const nextSource = replaceReference(entry.source, oldPath, newPath);
        next[key] = nextSource === entry.source ? entry : { ...entry, source: nextSource };
        mutated ||= nextSource !== entry.source;
      }
      if (mutated) nodeWrites.push({ pageId, nodeId, sources: next });
    }
  }

  Y.transact(doc.ydoc, () => {
    for (const write of variableWrites) {
      const written = store.setVariable(write.setId, write.variableId, write.variable);
      if (!written.ok) throw new Error('Variable consumer changed after synchronous preflight');
    }
    const renamed = store.renameVariable(variableId, oldPath, newPath);
    if (!renamed.ok) throw new Error('Variable rename changed after synchronous preflight');
    for (const write of nodeWrites) {
      const page = doc.getPage(write.pageId);
      if (!page) throw new Error('Node page changed after synchronous preflight');
      page.sceneGraph.updateComponent(write.nodeId, 'valueSources', { sources: write.sources });
    }
  }, doc);

  for (const write of variableWrites) report.variablesUpdated.push(write.reportPath);
  for (const write of nodeWrites) report.nodesUpdated.push(write.nodeId);

  return report;
}
