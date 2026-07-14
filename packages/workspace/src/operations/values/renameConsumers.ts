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
import type { WorkspacePage } from '../../doc/WorkspacePage';
import type { ValueSource } from '@repo/engine/nodes';
import * as Y from 'yjs';
import {
  rewriteRefsInVariableValue,
  rewriteRefsInVariableValueBatch,
  replaceReference,
  replaceReferences,
  type RemapReport,
  VariableBatchApplyInvariantError,
  VariableConsumerApplyInvariantError,
  type VariableBatchRenameFailure,
  type VariableBatchRenameMove,
  type VariableConsumerRenameFailure,
  type VariableId,
  type VariableWriteRecord,
} from '@repo/engine/variables';

export interface VariableConsumersBatchRenameInput {
  readonly setId: string;
  readonly moves: readonly VariableBatchRenameMove[];
  readonly updateConsumers: boolean;
}

export type VariableConsumersBatchRenameResult =
  | {
      readonly ok: true;
      readonly variablesUpdated: readonly string[];
      readonly nodesUpdated: readonly string[];
    }
  | VariableBatchRenameFailure;

/** Simultaneous, swap-safe variable and consumer rename plan. */
export function renameVariablesWithConsumersBatch(
  doc: WorkspaceDoc,
  input: VariableConsumersBatchRenameInput,
): VariableConsumersBatchRenameResult {
  const store = doc.variableStore;
  const renamePreflight = store.preflightRenameVariablesBatch(input.setId, input.moves);
  if (!renamePreflight.ok) return renamePreflight;

  const paths = new Map(input.moves.map((move) => [move.expectedPath, move.newPath]));
  if (input.updateConsumers) {
    for (const move of input.moves) {
      const owner = store.getVariableAtPath(input.setId, move.expectedPath);
      if (owner.kind === 'VariableNameConflict') {
        return Object.freeze({
          ok: false,
          reason: 'VariableNameConflict',
          conflictingIds: owner.conflictingIds,
        });
      }
    }
  }

  const variableWrites: Array<{
    readonly setId: string;
    readonly variableId: VariableId;
    readonly variable: VariableWriteRecord;
    readonly reportPath: string;
  }> = [];
  if (input.updateConsumers) {
    for (const [setId, set] of store.getSets()) {
      for (const variable of Object.values(set.variables)) {
        const currentPath = variable.path ?? variable.name;
        const nextValue = rewriteRefsInVariableValueBatch(variable.value, paths);
        if (nextValue === variable.value) continue;
        const nextVariable = {
          ...variable,
          path: currentPath,
          value: nextValue,
        };
        const writePreflight = store.preflightVariableWrite(setId, variable.id, nextVariable);
        if (!writePreflight.ok) return writePreflight;
        variableWrites.push({
          setId,
          variableId: variable.id,
          variable: nextVariable,
          reportPath: paths.get(currentPath) ?? currentPath,
        });
      }
    }
  }

  const nodeWrites: Array<{
    readonly sceneGraph: WorkspacePage['sceneGraph'];
    readonly nodeId: string;
    readonly sources: Record<string, ValueSource>;
  }> = [];
  if (input.updateConsumers) {
    const affected = new Map<string, { pageId: string; nodeId: string }>();
    for (const oldPath of paths.keys()) {
      for (const node of doc.valueSourceIndex.getNodesForVariable(oldPath)) {
        affected.set(`${node.pageId.length}:${node.pageId}${node.nodeId}`, node);
      }
    }
    for (const { pageId, nodeId } of affected.values()) {
      const sceneGraph = doc.getPage(pageId)?.sceneGraph;
      const sources = sceneGraph?.getNode(nodeId)?.components.valueSources?.sources;
      if (!sources) continue;
      const next: Record<string, ValueSource> = {};
      let mutated = false;
      for (const [key, entry] of Object.entries(sources)) {
        const nextSource = replaceReferences(entry.source, paths);
        next[key] = nextSource === entry.source ? entry : { ...entry, source: nextSource };
        mutated ||= nextSource !== entry.source;
      }
      if (mutated) nodeWrites.push({ sceneGraph, nodeId, sources: next });
    }
  }

  Y.transact(
    doc.ydoc,
    () => {
      for (const write of variableWrites) {
        const written = store.setVariable(write.setId, write.variableId, write.variable);
        if (!written.ok) {
          throw new VariableBatchApplyInvariantError({
            stage: 'VariableWrite',
            setId: write.setId,
            variableId: write.variableId,
            failure: written,
          });
        }
      }
      const renamed = store.renameVariablesBatch(input.setId, input.moves);
      if (!renamed.ok) {
        throw new VariableBatchApplyInvariantError({
          stage: 'VariableRename',
          setId: input.setId,
          failure: renamed,
        });
      }
      for (const write of nodeWrites) {
        write.sceneGraph.updateComponent(write.nodeId, 'valueSources', {
          sources: write.sources,
        });
      }
    },
    doc,
  );

  return Object.freeze({
    ok: true,
    variablesUpdated: Object.freeze([
      ...new Set([
        ...input.moves.map((move) => move.newPath),
        ...variableWrites.map((write) => write.reportPath),
      ]),
    ]),
    nodesUpdated: Object.freeze(nodeWrites.map((write) => write.nodeId)),
  });
}

export function renameVariableWithConsumers(
  doc: WorkspaceDoc,
  variableId: VariableId,
  oldPath: string,
  newPath: string,
  opts: { updateConsumers: boolean },
): RemapReport {
  const store = doc.variableStore;
  const variablesUpdated: string[] = [];
  const nodesUpdated: string[] = [];

  const selectedLocation = store.getVariableLocation(variableId);
  if (
    opts.updateConsumers &&
    selectedLocation.kind === 'Found' &&
    selectedLocation.location.path === oldPath
  ) {
    const oldPathOwner = store.getVariableAtPath(selectedLocation.location.setId, oldPath);
    if (oldPathOwner.kind === 'VariableNameConflict') {
      return conflictReport(oldPath, newPath, {
        ok: false,
        reason: 'VariableNameConflict',
        conflictingIds: oldPathOwner.conflictingIds,
      });
    }
  }

  if (oldPath === newPath) {
    return freezeRemapReport({
      oldPath,
      newPath,
      variablesUpdated,
      nodesUpdated,
      conflict: false,
    });
  }

  const renamePreflight = store.preflightVariableRename(variableId, oldPath, newPath);
  if (!renamePreflight.ok) {
    return conflictReport(oldPath, newPath, renamePreflight);
  }

  const variableWrites: Array<{
    setId: string;
    variableId: VariableId;
    variable: VariableWriteRecord;
    reportPath: string;
  }> = [];
  if (opts.updateConsumers) {
    for (const [otherSetId, set] of store.getSets()) {
      for (const variable of Object.values(set.variables)) {
        const path = variable.path ?? variable.name;
        const nextValue = rewriteRefsInVariableValue(variable.value, oldPath, newPath);
        if (nextValue !== variable.value) {
          // Apply a self-reference value rewrite at its current path before
          // the planned rename. Store shadows intentionally stay at their
          // pre-transaction state until the outer Yjs transaction completes.
          const nextPath = variable.id === variableId ? oldPath : path;
          const nextVariable = {
            ...variable,
            path: nextPath,
            value: nextValue,
          };
          const writePreflight = store.preflightVariableWrite(
            otherSetId,
            variable.id,
            nextVariable,
          );
          if (!writePreflight.ok) {
            return conflictReport(oldPath, newPath, writePreflight);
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
      const sources = doc.getPage(pageId)?.sceneGraph.getNode(nodeId)?.components
        .valueSources?.sources;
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

  Y.transact(
    doc.ydoc,
    () => {
      for (const write of variableWrites) {
        const written = store.setVariable(write.setId, write.variableId, write.variable);
        if (!written.ok) {
          throw new VariableConsumerApplyInvariantError({
            stage: 'VariableWrite',
            setId: write.setId,
            variableId: write.variableId,
            failure: written,
          });
        }
      }
      const renamed = store.renameVariable(variableId, oldPath, newPath);
      if (!renamed.ok) {
        throw new VariableConsumerApplyInvariantError({
          stage: 'VariableRename',
          variableId,
          oldPath,
          newPath,
          failure: renamed,
        });
      }
      for (const write of nodeWrites) {
        const page = doc.getPage(write.pageId);
        if (!page) {
          throw new VariableConsumerApplyInvariantError({
            stage: 'NodeWrite',
            pageId: write.pageId,
            nodeId: write.nodeId,
            reason: 'PageMissing',
          });
        }
        page.sceneGraph.updateComponent(write.nodeId, 'valueSources', {
          sources: write.sources,
        });
      }
    },
    doc,
  );

  for (const write of variableWrites) variablesUpdated.push(write.reportPath);
  for (const write of nodeWrites) nodesUpdated.push(write.nodeId);

  return freezeRemapReport({
    oldPath,
    newPath,
    variablesUpdated,
    nodesUpdated,
    conflict: false,
  });
}

function conflictReport(
  oldPath: string,
  newPath: string,
  failure: VariableConsumerRenameFailure,
): RemapReport {
  return freezeRemapReport({
    oldPath,
    newPath,
    variablesUpdated: [],
    nodesUpdated: [],
    conflict: true,
    failure,
  });
}

function freezeRemapReport(report: RemapReport): RemapReport {
  const copy = structuredClone(report) as RemapReport;
  const pending: object[] = [copy];
  const seen = new WeakSet<object>();
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const child of Object.values(current)) {
      if (child !== null && typeof child === 'object') pending.push(child);
    }
    Object.freeze(current);
  }
  return copy;
}
