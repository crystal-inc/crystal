/**
 * Rename a variable and rewrite every consumer — other variables'
 * `{ref}` / `$ref` / reference-kind values AND node `valueSources`
 * across all pages in the workspace.
 *
 * The caller supplies the callback-scoped workspace mutation capability, so
 * the whole rewrite belongs to its already-open logical action. No propagation
 * is triggered here; callsites run it through the same capability afterward.
 *
 * Pure doc / store / graph orchestration: no React, no editor state.
 */

import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { WorkspaceMutationContext } from '../../mutations/WorkspaceMutationContext';
import type { ValueSource } from '@repo/engine/nodes';
import {
  consumerAddressKey,
  type ConsumerAddress,
} from '../../indexes/ValueSourceIndex';
import { applyEditIntents } from '../applyEditIntents';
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
  mutation: WorkspaceMutationContext,
  input: VariableConsumersBatchRenameInput,
): VariableConsumersBatchRenameResult {
  const store = mutation.variables();
  const renamePreflight = store.preflightRenameVariablesBatch(
    input.setId,
    input.moves,
  );
  if (!renamePreflight.ok) return renamePreflight;

  const paths = new Map(
    input.moves.map((move) => [move.expectedPath, move.newPath]),
  );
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
      for (const variable of set.variables.values()) {
        const currentPath = variable.path ?? variable.name;
        const nextValue = rewriteRefsInVariableValueBatch(
          variable.value,
          paths,
        );
        if (nextValue === variable.value) continue;
        const nextVariable = {
          ...variable,
          path: currentPath,
          value: nextValue,
        };
        const writePreflight = store.preflightVariableWrite(
          setId,
          variable.id,
          nextVariable,
        );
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

  const consumerWrites: Array<{
    readonly address: ConsumerAddress;
    readonly source: ValueSource;
  }> = [];
  if (input.updateConsumers) {
    const affected = new Map<string, ConsumerAddress>();
    for (const oldPath of paths.keys()) {
      for (const address of doc.valueSourceIndex.getConsumersForVariable(
        oldPath,
      )) {
        affected.set(consumerAddressKey(address), address);
      }
    }
    for (const address of affected.values()) {
      const source = doc.valueSourceIndex.getSource(address);
      if (!source) continue;
      const nextSource = replaceReferences(source.source, paths);
      if (nextSource !== source.source) {
        consumerWrites.push({
          address,
          source: { ...source, source: nextSource },
        });
      }
    }
  }

  for (const write of variableWrites) {
    const written = store.setVariable(
      write.setId,
      write.variableId,
      write.variable,
    );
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
  for (const [pageId, writes] of groupConsumerWrites(consumerWrites)) {
    applyEditIntents(doc, mutation, {
      pageId,
      intents: writes.map(({ address, source }) => ({
        kind: 'set-binding-source' as const,
        target: address.sceneTarget,
        binding: address.bindingTarget,
        source,
      })),
    });
  }

  return Object.freeze({
    ok: true,
    variablesUpdated: Object.freeze([
      ...new Set([
        ...input.moves.map((move) => move.newPath),
        ...variableWrites.map((write) => write.reportPath),
      ]),
    ]),
    nodesUpdated: Object.freeze(uniqueOwnerIds(consumerWrites)),
  });
}

export function renameVariableWithConsumers(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  variableId: VariableId,
  oldPath: string,
  newPath: string,
  opts: { updateConsumers: boolean },
): RemapReport {
  const store = mutation.variables();
  const variablesUpdated: string[] = [];
  const nodesUpdated: string[] = [];

  const selectedLocation = store.getVariableLocation(variableId);
  if (
    opts.updateConsumers &&
    selectedLocation.kind === 'Found' &&
    selectedLocation.location.path === oldPath
  ) {
    const oldPathOwner = store.getVariableAtPath(
      selectedLocation.location.setId,
      oldPath,
    );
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

  const renamePreflight = store.preflightVariableRename(
    variableId,
    oldPath,
    newPath,
  );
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
      for (const variable of set.variables.values()) {
        const path = variable.path ?? variable.name;
        const nextValue = rewriteRefsInVariableValue(
          variable.value,
          oldPath,
          newPath,
        );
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

  const consumerWrites: Array<{
    address: ConsumerAddress;
    source: ValueSource;
  }> = [];
  if (opts.updateConsumers) {
    const affected = doc.valueSourceIndex.getConsumersForVariable(oldPath);
    for (const address of affected) {
      const source = doc.valueSourceIndex.getSource(address);
      if (!source) continue;
      const nextSource = replaceReference(source.source, oldPath, newPath);
      if (nextSource !== source.source) {
        consumerWrites.push({
          address,
          source: { ...source, source: nextSource },
        });
      }
    }
  }

  for (const write of variableWrites) {
    const written = store.setVariable(
      write.setId,
      write.variableId,
      write.variable,
    );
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
  for (const [pageId, writes] of groupConsumerWrites(consumerWrites)) {
    try {
      applyEditIntents(doc, mutation, {
        pageId,
        intents: writes.map(({ address, source }) => ({
          kind: 'set-binding-source' as const,
          target: address.sceneTarget,
          binding: address.bindingTarget,
          source,
        })),
      });
    } catch {
      const first = writes[0]!;
      throw new VariableConsumerApplyInvariantError({
        stage: 'NodeWrite',
        pageId,
        nodeId: ownerNodeId(first.address),
        reason: 'PageMissing',
      });
    }
  }

  for (const write of variableWrites) variablesUpdated.push(write.reportPath);
  nodesUpdated.push(...uniqueOwnerIds(consumerWrites));

  return freezeRemapReport({
    oldPath,
    newPath,
    variablesUpdated,
    nodesUpdated,
    conflict: false,
  });
}

function groupConsumerWrites<T extends { readonly address: ConsumerAddress }>(
  writes: readonly T[],
): ReadonlyMap<string, readonly T[]> {
  const grouped = new Map<string, T[]>();
  for (const write of writes) {
    const page = grouped.get(write.address.pageId);
    if (page) page.push(write);
    else grouped.set(write.address.pageId, [write]);
  }
  return grouped;
}

function ownerNodeId(address: ConsumerAddress): string {
  return address.sceneTarget.kind === 'node'
    ? address.sceneTarget.nodeId
    : address.sceneTarget.instanceId;
}

function uniqueOwnerIds(
  writes: readonly { readonly address: ConsumerAddress }[],
): string[] {
  return [...new Set(writes.map(({ address }) => ownerNodeId(address)))];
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
