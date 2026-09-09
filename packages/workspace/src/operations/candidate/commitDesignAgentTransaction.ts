import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { canonicalJsonStringify } from '@repo/shared';
import * as Y from 'yjs';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import { WorkspaceActionRunner } from '../../mutations/WorkspaceActionRunner';
import type { CommitAcceptedCandidateInput } from './commitAcceptedCandidate';
import {
  executePreparedAcceptedCandidateCommit,
  prepareAcceptedCandidateCommit,
  serializeAcceptedCandidateCommit,
  type PreparedAcceptedCandidateCommit,
} from './commitAcceptedCandidate';
import {
  createDesignAgentCommitReceipt,
  parseDesignAgentCommitAuthorization,
  type DesignAgentCommitAuthorizationV1,
  type DesignAgentCommitReceiptV1,
} from './designAgentCommitContracts';
import {
  DesignAgentCommitLedgerError,
  designAgentCommitLedgerFor,
  type DesignAgentCommitReceiptLookupV1,
} from './designAgentCommitLedger';

export interface CommitDesignAgentTransactionInputV1 {
  readonly candidate: CommitAcceptedCandidateInput;
  readonly authorization: DesignAgentCommitAuthorizationV1;
}

/**
 * The opaque handle a caller holds between preparation and the one mutation.
 *
 * It carries no plan a caller could edit and no workspace a caller could reach:
 * the prepared state lives in a module-private `WeakMap`, so the only thing a
 * holder can do with it is hand it back to {@link commitDesignAgentTransaction}
 * exactly once. That is what lets an outer transaction — a PostgreSQL one on
 * the server — own the moment the bytes are written without owning the bytes.
 */
export interface PreparedDesignAgentTransactionV1 {
  readonly kind: 'prepared-design-agent-transaction';
}

export interface CommitPreparedDesignAgentTransactionInputV1 {
  readonly prepared: PreparedDesignAgentTransactionV1;
}

export type CommitDesignAgentTransactionRequestV1 =
  | CommitDesignAgentTransactionInputV1
  | CommitPreparedDesignAgentTransactionInputV1;

export type DesignAgentCommitRejectionCodeV1 =
  | 'INVALID_DESIGN_AGENT_COMMIT'
  | 'DESIGN_AGENT_COMMIT_IDENTITY_CONFLICT'
  | 'DESIGN_AGENT_COMMIT_FENCE_STALE'
  | 'CANDIDATE_COMMIT_REJECTED';

export type CommitDesignAgentTransactionResultV1 =
  | Readonly<{
      kind: 'COMMIT_PERSISTED';
      receipt: DesignAgentCommitReceiptV1;
      replayed: boolean;
      /**
       * Exactly one encoded Yjs update: the diff between the state vector
       * captured immediately before this commit's transaction and the state
       * that transaction left behind. A caller that must persist bytes before
       * publishing them never re-encodes and can never publish a second
       * transaction's bytes by mistake.
       */
      encodedWorkspaceTransaction: Uint8Array;
    }>
  | Readonly<{
      kind: 'COMMIT_REJECTED';
      reason: Readonly<{
        code: DesignAgentCommitRejectionCodeV1;
        message: string;
      }>;
    }>;

export type PrepareDesignAgentTransactionResultV1 =
  | Readonly<{
      kind: 'COMMIT_PREPARED';
      prepared: PreparedDesignAgentTransactionV1;
    }>
  | CommitDesignAgentTransactionResultV1;

interface DesignAgentCommitTestSeam {
  readonly afterTargetOperationApplied?: (operationIndex: number) => void;
}

interface StoredPreparedDesignAgentTransaction {
  readonly input: CommitDesignAgentTransactionInputV1;
  readonly authorization: DesignAgentCommitAuthorizationV1;
  readonly candidate: PreparedAcceptedCandidateCommit;
}

const PREPARED_TRANSACTIONS = new WeakMap<
  PreparedDesignAgentTransactionV1,
  StoredPreparedDesignAgentTransaction
>();

class DesignAgentCommitError extends Error {
  readonly code: DesignAgentCommitRejectionCodeV1;

  constructor(code: DesignAgentCommitRejectionCodeV1, message: string) {
    super(message);
    this.name = 'DesignAgentCommitError';
    this.code = code;
  }
}

function fail(code: DesignAgentCommitRejectionCodeV1, message: string): never {
  throw new DesignAgentCommitError(code, message);
}

function pageSnapshotHash(input: CommitAcceptedCandidateInput): string {
  return hashNativeSceneSnapshot(
    encodeNativeSceneSnapshot(
      input.page.sceneGraph,
      input.page.sceneGraph.getRootIds(),
    ),
  );
}

function receiptAuthorization(
  receipt: DesignAgentCommitReceiptV1,
): DesignAgentCommitAuthorizationV1 {
  return {
    schemaVersion: receipt.schemaVersion,
    transactionId: receipt.transactionId,
    idempotencyKey: receipt.idempotencyKey,
    runId: receipt.runId,
    intentRevision: receipt.intentRevision,
    cancelEpoch: receipt.cancelEpoch,
    baseRevision: receipt.baseRevision,
    patchHash: receipt.patchHash,
    inverseArtifactRef: receipt.inverseArtifactRef,
    approvalHash: receipt.approvalHash,
    permitHash: receipt.permitHash,
    actor: receipt.actor,
    audit: receipt.audit,
    enabledOutbox: receipt.enabledOutbox,
    disabledObligations: receipt.disabledObligations,
  };
}

function readExactReplay(
  input: CommitDesignAgentTransactionInputV1,
  authorization: DesignAgentCommitAuthorizationV1,
): DesignAgentCommitReceiptV1 | null {
  const ledger = designAgentCommitLedgerFor(input.candidate.workspace);
  const byTransaction = ledger.readReceipt({
    transactionId: authorization.transactionId,
  });
  const byIdempotency = ledger.readReceipt({
    idempotencyKey: authorization.idempotencyKey,
  });
  if (!byTransaction && !byIdempotency) return null;
  if (
    !byTransaction ||
    !byIdempotency ||
    byTransaction.receiptHash !== byIdempotency.receiptHash ||
    canonicalJsonStringify(receiptAuthorization(byTransaction)) !==
      canonicalJsonStringify(authorization)
  ) {
    fail(
      'DESIGN_AGENT_COMMIT_IDENTITY_CONFLICT',
      'transaction or idempotency identity is bound to different commit bytes',
    );
  }
  return byTransaction;
}

function validateCrossContractFences(
  input: CommitDesignAgentTransactionInputV1,
  authorization: DesignAgentCommitAuthorizationV1,
): void {
  const { candidate } = input;
  if (
    candidate.workspace.getWorkspaceId() !== authorization.actor.workspaceId ||
    candidate.workspace.getWorkspaceId() !==
      authorization.inverseArtifactRef.workspaceId
  ) {
    fail(
      'INVALID_DESIGN_AGENT_COMMIT',
      'authorization does not belong to the target workspace',
    );
  }
  if (
    candidate.commitIdempotencyKey !== authorization.idempotencyKey ||
    candidate.capability === null ||
    typeof candidate.capability !== 'object'
  ) {
    fail(
      'INVALID_DESIGN_AGENT_COMMIT',
      'candidate and design-agent idempotency identities differ',
    );
  }
  const capability = candidate.capability as {
    readonly runId?: unknown;
    readonly operationHash?: unknown;
  };
  if (
    capability.runId !== authorization.runId ||
    capability.operationHash !== authorization.patchHash
  ) {
    fail(
      'INVALID_DESIGN_AGENT_COMMIT',
      'candidate does not match the authorized run and patch',
    );
  }
  if (pageSnapshotHash(candidate) !== authorization.baseRevision) {
    fail(
      'DESIGN_AGENT_COMMIT_FENCE_STALE',
      'canonical base revision changed before commit preparation',
    );
  }
}

function rejection(cause: unknown): CommitDesignAgentTransactionResultV1 {
  let code: DesignAgentCommitRejectionCodeV1 = 'CANDIDATE_COMMIT_REJECTED';
  let message = 'Design agent commit failed';
  if (cause instanceof DesignAgentCommitError) {
    code = cause.code;
    message = cause.message;
  } else if (cause instanceof DesignAgentCommitLedgerError) {
    code =
      cause.code === 'DESIGN_AGENT_COMMIT_IDENTITY_CONFLICT'
        ? 'DESIGN_AGENT_COMMIT_IDENTITY_CONFLICT'
        : 'INVALID_DESIGN_AGENT_COMMIT';
    message = cause.message;
  } else if (cause instanceof Error) {
    if (cause.name === 'DesignAgentCommitContractError') {
      code = 'INVALID_DESIGN_AGENT_COMMIT';
    }
    message = cause.message;
  }
  return Object.freeze({
    kind: 'COMMIT_REJECTED' as const,
    reason: Object.freeze({ code, message }),
  });
}

function persisted(
  receipt: DesignAgentCommitReceiptV1,
  replayed: boolean,
  encodedWorkspaceTransaction: Uint8Array,
): CommitDesignAgentTransactionResultV1 {
  return Object.freeze({
    kind: 'COMMIT_PERSISTED' as const,
    receipt,
    replayed,
    encodedWorkspaceTransaction,
  });
}

/** The empty diff a replay produces: the caller wrote nothing this time. */
function noWorkspaceTransaction(workspace: WorkspaceDoc): Uint8Array {
  return Y.encodeStateAsUpdate(
    workspace.ydoc,
    Y.encodeStateVector(workspace.ydoc),
  );
}

function isPreparedRequest(
  request: CommitDesignAgentTransactionRequestV1,
): request is CommitPreparedDesignAgentTransactionInputV1 {
  return (
    request !== null &&
    typeof request === 'object' &&
    Object.keys(request).length === 1 &&
    'prepared' in request
  );
}

/**
 * The one field-set gate. It runs before anything reads the workspace, so a
 * malformed input is reported as a malformed input rather than as whatever
 * property access failed first.
 */
function requireCommitInput(
  input: CommitDesignAgentTransactionInputV1,
): CommitAcceptedCandidateInput {
  if (
    input === null ||
    typeof input !== 'object' ||
    Object.keys(input).length !== 2 ||
    !('candidate' in input) ||
    !('authorization' in input) ||
    input.candidate === null ||
    typeof input.candidate !== 'object'
  ) {
    fail('INVALID_DESIGN_AGENT_COMMIT', 'commit input has an invalid field set');
  }
  return input.candidate;
}

async function prepareInternal(
  input: CommitDesignAgentTransactionInputV1,
): Promise<PrepareDesignAgentTransactionResultV1> {
  requireCommitInput(input);
  const authorization = parseDesignAgentCommitAuthorization(
    input.authorization,
  );
  const replay = readExactReplay(input, authorization);
  if (replay) {
    return persisted(
      replay,
      true,
      noWorkspaceTransaction(input.candidate.workspace),
    );
  }
  validateCrossContractFences(input, authorization);
  const candidate = await prepareAcceptedCandidateCommit(input.candidate);
  const prepared = Object.freeze({
    kind: 'prepared-design-agent-transaction' as const,
  });
  PREPARED_TRANSACTIONS.set(prepared, { input, authorization, candidate });
  return Object.freeze({ kind: 'COMMIT_PREPARED' as const, prepared });
}

async function applyPreparedInternal(
  handle: PreparedDesignAgentTransactionV1,
  seam?: DesignAgentCommitTestSeam,
): Promise<CommitDesignAgentTransactionResultV1> {
  const stored = PREPARED_TRANSACTIONS.get(handle);
  if (!stored) {
    fail(
      'INVALID_DESIGN_AGENT_COMMIT',
      'prepared design agent transaction is unknown or already consumed',
    );
  }
  PREPARED_TRANSACTIONS.delete(handle);
  const { input, authorization } = stored;
  const queuedReplay = readExactReplay(input, authorization);
  if (queuedReplay) {
    return persisted(
      queuedReplay,
      true,
      noWorkspaceTransaction(input.candidate.workspace),
    );
  }
  validateCrossContractFences(input, authorization);
  const runner =
    input.candidate.runner ??
    new WorkspaceActionRunner(input.candidate.workspace, {
      ownerId: 'design-agent-commit',
    });
  const action = await runner.run(
    'Commit design agent transaction',
    (_mutation, scope) => {
      let result: CommitDesignAgentTransactionResultV1 | undefined;
      // Captured HERE, not at preparation: the encoded update must be exactly
      // the bytes this transaction writes, not the bytes accumulated since a
      // preparation that may have been made a moment earlier.
      const baseStateVector = Y.encodeStateVector(input.candidate.workspace.ydoc);
      input.candidate.workspace.ydoc.transact(() => {
        const transactionReplay = readExactReplay(input, authorization);
        if (transactionReplay) {
          result = persisted(transactionReplay, true, new Uint8Array());
          return;
        }
        if (pageSnapshotHash(input.candidate) !== authorization.baseRevision) {
          fail(
            'DESIGN_AGENT_COMMIT_FENCE_STALE',
            'canonical base revision changed before the atomic transaction',
          );
        }
        const candidateResult = executePreparedAcceptedCandidateCommit(
          stored.candidate,
          scope,
          seam,
        );
        if (candidateResult.replayed) {
          fail(
            'DESIGN_AGENT_COMMIT_IDENTITY_CONFLICT',
            'legacy candidate receipt exists without a design-agent bundle',
          );
        }
        if (
          candidateResult.receipt.previousSnapshotHash !==
            authorization.baseRevision ||
          candidateResult.receipt.operationHash !== authorization.patchHash
        ) {
          fail(
            'DESIGN_AGENT_COMMIT_FENCE_STALE',
            'candidate commit did not preserve the authorized fences',
          );
        }
        const persistedAt = new Date().toISOString();
        const receipt = createDesignAgentCommitReceipt({
          authorization,
          committedRevision: candidateResult.receipt.committedSnapshotHash,
          persistedAt,
          candidateCommitReceipt: candidateResult.receipt,
        });
        const ledger = designAgentCommitLedgerFor(input.candidate.workspace);
        const checkpoint = ledger.checkpoint(receipt);
        scope.onRollback(() => ledger.restore(checkpoint));
        ledger.writeSuccess(receipt);
        result = persisted(receipt, false, new Uint8Array());
      }, scope.origin);
      if (!result) {
        fail(
          'INVALID_DESIGN_AGENT_COMMIT',
          'atomic transaction produced no result',
        );
      }
      if (result.kind !== 'COMMIT_PERSISTED') return result;
      return persisted(
        result.receipt,
        result.replayed,
        Y.encodeStateAsUpdate(input.candidate.workspace.ydoc, baseStateVector),
      );
    },
  );
  if (!action.ok) {
    throw action.error.cause ?? new Error(action.error.message);
  }
  return action.value;
}

/**
 * Prepare a canonical design-agent transaction WITHOUT mutating the workspace.
 *
 * Everything that can reject — the closed authorization schema, exact replay
 * lookup under both identities, the cross-contract fences, and the candidate's
 * own dry run — happens here, so a caller holding an outer transaction knows
 * before it opens that the only remaining step is one Yjs write.
 */
export function prepareDesignAgentTransaction(
  input: CommitDesignAgentTransactionInputV1,
): Promise<PrepareDesignAgentTransactionResultV1> {
  let workspace: WorkspaceDoc;
  try {
    workspace = requireCommitInput(input).workspace;
  } catch (cause) {
    return Promise.resolve(rejection(cause));
  }
  return serializeAcceptedCandidateCommit(workspace, async () => {
    try {
      return await prepareInternal(input);
    } catch (cause) {
      return rejection(cause);
    }
  });
}

async function commitDesignAgentTransactionInternal(
  request: CommitDesignAgentTransactionRequestV1,
  seam?: DesignAgentCommitTestSeam,
): Promise<CommitDesignAgentTransactionResultV1> {
  if (isPreparedRequest(request)) {
    const stored = PREPARED_TRANSACTIONS.get(request.prepared);
    if (!stored) {
      return rejection(
        new DesignAgentCommitError(
          'INVALID_DESIGN_AGENT_COMMIT',
          'prepared design agent transaction is unknown or already consumed',
        ),
      );
    }
    return serializeAcceptedCandidateCommit(
      stored.input.candidate.workspace,
      async () => {
        try {
          return await applyPreparedInternal(request.prepared, seam);
        } catch (cause) {
          return rejection(cause);
        }
      },
    );
  }
  const input = request;
  let workspace: WorkspaceDoc;
  try {
    workspace = requireCommitInput(input).workspace;
  } catch (cause) {
    return rejection(cause);
  }
  return serializeAcceptedCandidateCommit(workspace, async () => {
    try {
      const prepared = await prepareInternal(input);
      if (prepared.kind !== 'COMMIT_PREPARED') return prepared;
      return await applyPreparedInternal(prepared.prepared, seam);
    } catch (cause) {
      return rejection(cause);
    }
  });
}

/**
 * THE canonical v0.2 mutation entry.
 *
 * It accepts either the complete input — preparing and applying inside one
 * serialized lane — or a handle from {@link prepareDesignAgentTransaction},
 * which applies exactly the one prepared transaction. There is no third way to
 * write a design-agent commit into a workspace.
 */
export function commitDesignAgentTransaction(
  request: CommitDesignAgentTransactionRequestV1,
): Promise<CommitDesignAgentTransactionResultV1> {
  return commitDesignAgentTransactionInternal(request);
}

export function readDesignAgentCommitReceipt(
  workspace: WorkspaceDoc,
  lookup: DesignAgentCommitReceiptLookupV1,
): DesignAgentCommitReceiptV1 | null {
  return designAgentCommitLedgerFor(workspace).readReceipt(lookup);
}

/** @internal Direct-module fault seam; intentionally absent from barrels. */
export function commitDesignAgentTransactionForTesting(
  request: CommitDesignAgentTransactionRequestV1,
  seam: DesignAgentCommitTestSeam,
): Promise<CommitDesignAgentTransactionResultV1> {
  return commitDesignAgentTransactionInternal(request, seam);
}
