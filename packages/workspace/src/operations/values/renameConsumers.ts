/**
 * Rename a token and rewrite every consumer — other tokens'
 * `{ref}` / `$ref` / reference-kind values AND node `valueSources`
 * across all pages in the workspace.
 *
 * The caller supplies the callback-scoped workspace mutation capability, so
 * the whole rewrite belongs to its already-open logical action. No propagation
 * is triggered here; callsites run it through the same capability afterward.
 *
 * Pure doc / store / graph orchestration: no React, no editor state.
 */

import type { WorkspaceDoc } from '../../design-document/WorkspaceDoc';
import type { WorkspaceMutationContext } from '../../mutations/WorkspaceMutationContext';
import type { ValueSource } from '@repo/engine/nodes';
import {
  consumerAddressKey,
  type ConsumerAddress,
} from '../../indexes/ValueSourceIndex';
import { applyEditIntents } from '../applyEditIntents';
import {
  rewriteRefsInTokenValue,
  rewriteRefsInTokenValueBatch,
  replaceReference,
  replaceReferences,
  type RemapReport,
  TokenBatchApplyInvariantError,
  TokenConsumerApplyInvariantError,
  type TokenBatchRenameFailure,
  type TokenBatchRenameMove,
  type TokenConsumerRenameFailure,
  type TokenId,
  type TokenWriteRecord,
} from '@repo/engine/tokens';

export interface TokenConsumersBatchRenameInput {
  readonly setId: string;
  readonly moves: readonly TokenBatchRenameMove[];
  readonly updateConsumers: boolean;
}

export type TokenConsumersBatchRenameResult =
  | {
      readonly ok: true;
      readonly tokensUpdated: readonly string[];
      readonly nodesUpdated: readonly string[];
    }
  | TokenBatchRenameFailure;

/** Simultaneous, swap-safe token and consumer rename plan. */
export function renameTokensWithConsumersBatch(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  input: TokenConsumersBatchRenameInput,
): TokenConsumersBatchRenameResult {
  const store = mutation.tokens();
  const renamePreflight = store.preflightRenameTokensBatch(
    input.setId,
    input.moves,
  );
  if (!renamePreflight.ok) return renamePreflight;

  const paths = new Map(
    input.moves.map((move) => [move.expectedPath, move.newPath]),
  );
  if (input.updateConsumers) {
    for (const move of input.moves) {
      const owner = store.getTokenAtPath(input.setId, move.expectedPath);
      if (owner.kind === 'TokenNameConflict') {
        return Object.freeze({
          ok: false,
          reason: 'TokenNameConflict',
          conflictingIds: owner.conflictingIds,
        });
      }
    }
  }

  const tokenWrites: Array<{
    readonly setId: string;
    readonly tokenId: TokenId;
    readonly token: TokenWriteRecord;
    readonly reportPath: string;
  }> = [];
  if (input.updateConsumers) {
    for (const [setId, set] of store.getSets()) {
      for (const token of set.tokens.values()) {
        const currentPath = token.path ?? token.name;
        const nextValue = rewriteRefsInTokenValueBatch(
          token.value,
          paths,
        );
        if (nextValue === token.value) continue;
        const nextToken = {
          ...token,
          path: currentPath,
          value: nextValue,
        };
        const writePreflight = store.preflightTokenWrite(
          setId,
          token.id,
          nextToken,
        );
        if (!writePreflight.ok) return writePreflight;
        tokenWrites.push({
          setId,
          tokenId: token.id,
          token: nextToken,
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
      for (const address of doc.valueSourceIndex.getConsumersForToken(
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

  for (const write of tokenWrites) {
    const written = store.setToken(
      write.setId,
      write.tokenId,
      write.token,
    );
    if (!written.ok) {
      throw new TokenBatchApplyInvariantError({
        stage: 'TokenWrite',
        setId: write.setId,
        tokenId: write.tokenId,
        failure: written,
      });
    }
  }
  const renamed = store.renameTokensBatch(input.setId, input.moves);
  if (!renamed.ok) {
    throw new TokenBatchApplyInvariantError({
      stage: 'TokenRename',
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
    tokensUpdated: Object.freeze([
      ...new Set([
        ...input.moves.map((move) => move.newPath),
        ...tokenWrites.map((write) => write.reportPath),
      ]),
    ]),
    nodesUpdated: Object.freeze(uniqueOwnerIds(consumerWrites)),
  });
}

export function renameTokenWithConsumers(
  doc: WorkspaceDoc,
  mutation: WorkspaceMutationContext,
  tokenId: TokenId,
  oldPath: string,
  newPath: string,
  opts: { updateConsumers: boolean },
): RemapReport {
  const store = mutation.tokens();
  const tokensUpdated: string[] = [];
  const nodesUpdated: string[] = [];

  const selectedLocation = store.getTokenLocation(tokenId);
  if (
    opts.updateConsumers &&
    selectedLocation.kind === 'Found' &&
    selectedLocation.location.path === oldPath
  ) {
    const oldPathOwner = store.getTokenAtPath(
      selectedLocation.location.setId,
      oldPath,
    );
    if (oldPathOwner.kind === 'TokenNameConflict') {
      return conflictReport(oldPath, newPath, {
        ok: false,
        reason: 'TokenNameConflict',
        conflictingIds: oldPathOwner.conflictingIds,
      });
    }
  }

  if (oldPath === newPath) {
    return freezeRemapReport({
      oldPath,
      newPath,
      tokensUpdated,
      nodesUpdated,
      conflict: false,
    });
  }

  const renamePreflight = store.preflightTokenRename(
    tokenId,
    oldPath,
    newPath,
  );
  if (!renamePreflight.ok) {
    return conflictReport(oldPath, newPath, renamePreflight);
  }

  const tokenWrites: Array<{
    setId: string;
    tokenId: TokenId;
    token: TokenWriteRecord;
    reportPath: string;
  }> = [];
  if (opts.updateConsumers) {
    for (const [otherSetId, set] of store.getSets()) {
      for (const token of set.tokens.values()) {
        const path = token.path ?? token.name;
        const nextValue = rewriteRefsInTokenValue(
          token.value,
          oldPath,
          newPath,
        );
        if (nextValue !== token.value) {
          // Apply a self-reference value rewrite at its current path before
          // the planned rename. Store shadows intentionally stay at their
          // pre-transaction state until the outer Yjs transaction completes.
          const nextPath = token.id === tokenId ? oldPath : path;
          const nextToken = {
            ...token,
            path: nextPath,
            value: nextValue,
          };
          const writePreflight = store.preflightTokenWrite(
            otherSetId,
            token.id,
            nextToken,
          );
          if (!writePreflight.ok) {
            return conflictReport(oldPath, newPath, writePreflight);
          }
          tokenWrites.push({
            setId: otherSetId,
            tokenId: token.id,
            token: nextToken,
            reportPath: token.id === tokenId ? newPath : path,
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
    const affected = doc.valueSourceIndex.getConsumersForToken(oldPath);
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

  for (const write of tokenWrites) {
    const written = store.setToken(
      write.setId,
      write.tokenId,
      write.token,
    );
    if (!written.ok) {
      throw new TokenConsumerApplyInvariantError({
        stage: 'TokenWrite',
        setId: write.setId,
        tokenId: write.tokenId,
        failure: written,
      });
    }
  }
  const renamed = store.renameToken(tokenId, oldPath, newPath);
  if (!renamed.ok) {
    throw new TokenConsumerApplyInvariantError({
      stage: 'TokenRename',
      tokenId,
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
      throw new TokenConsumerApplyInvariantError({
        stage: 'NodeWrite',
        pageId,
        nodeId: ownerNodeId(first.address),
        reason: 'PageMissing',
      });
    }
  }

  for (const write of tokenWrites) tokensUpdated.push(write.reportPath);
  nodesUpdated.push(...uniqueOwnerIds(consumerWrites));

  return freezeRemapReport({
    oldPath,
    newPath,
    tokensUpdated,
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
  failure: TokenConsumerRenameFailure,
): RemapReport {
  return freezeRemapReport({
    oldPath,
    newPath,
    tokensUpdated: [],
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
