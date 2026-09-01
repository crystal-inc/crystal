import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { canonicalJsonStringify } from '@repo/shared';
import type { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import { WorkspaceActionRunner } from '../../mutations/WorkspaceActionRunner';
import type { CommitAcceptedCandidateInput } from './commitAcceptedCandidate';
import {
  executePreparedAcceptedCandidateCommit,
  prepareAcceptedCandidateCommit,
  serializeAcceptedCandidateCommit,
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

export type CommitDesignAgentTransactionResultV1 =
  | Readonly<{
      kind: 'COMMIT_PERSISTED';
      receipt: DesignAgentCommitReceiptV1;
      replayed: boolean;
    }>
  | Readonly<{
      kind: 'COMMIT_REJECTED';
      reason: Readonly<{
        code:
          | 'INVALID_DESIGN_AGENT_COMMIT'
          | 'DESIGN_AGENT_COMMIT_IDENTITY_CONFLICT'
          | 'DESIGN_AGENT_COMMIT_FENCE_STALE'
          | 'CANDIDATE_COMMIT_REJECTED';
        message: string;
      }>;
    }>;

interface DesignAgentCommitTestSeam {
  readonly afterTargetOperationApplied?: (operationIndex: number) => void;
}

class DesignAgentCommitError extends Error {
  readonly code: Extract<
    CommitDesignAgentTransactionResultV1,
    { kind: 'COMMIT_REJECTED' }
  >['reason']['code'];

  constructor(
    code: Extract<
      CommitDesignAgentTransactionResultV1,
      { kind: 'COMMIT_REJECTED' }
    >['reason']['code'],
    message: string,
  ) {
    super(message);
    this.name = 'DesignAgentCommitError';
    this.code = code;
  }
}

function fail(code: DesignAgentCommitError['code'], message: string): never {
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
  let code: Extract<
    CommitDesignAgentTransactionResultV1,
    { kind: 'COMMIT_REJECTED' }
  >['reason']['code'] = 'CANDIDATE_COMMIT_REJECTED';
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

async function commitDesignAgentTransactionInternal(
  input: CommitDesignAgentTransactionInputV1,
  seam?: DesignAgentCommitTestSeam,
): Promise<CommitDesignAgentTransactionResultV1> {
  try {
    if (
      input === null ||
      typeof input !== 'object' ||
      Object.keys(input).length !== 2 ||
      !('candidate' in input) ||
      !('authorization' in input)
    ) {
      fail(
        'INVALID_DESIGN_AGENT_COMMIT',
        'commit input has an invalid field set',
      );
    }
    const authorization = parseDesignAgentCommitAuthorization(
      input.authorization,
    );
    const replay = readExactReplay(input, authorization);
    if (replay) {
      return Object.freeze({
        kind: 'COMMIT_PERSISTED' as const,
        receipt: replay,
        replayed: true,
      });
    }
    validateCrossContractFences(input, authorization);
    return await serializeAcceptedCandidateCommit(
      input.candidate.workspace,
      async () => {
        const queuedReplay = readExactReplay(input, authorization);
        if (queuedReplay) {
          return Object.freeze({
            kind: 'COMMIT_PERSISTED' as const,
            receipt: queuedReplay,
            replayed: true,
          });
        }
        validateCrossContractFences(input, authorization);
        const prepared = await prepareAcceptedCandidateCommit(input.candidate);
        const runner =
          input.candidate.runner ??
          new WorkspaceActionRunner(input.candidate.workspace, {
            ownerId: 'design-agent-commit',
          });
        const action = await runner.run(
          'Commit design agent transaction',
          (_mutation, scope) => {
            let result: CommitDesignAgentTransactionResultV1 | undefined;
            input.candidate.workspace.ydoc.transact(() => {
              const transactionReplay = readExactReplay(input, authorization);
              if (transactionReplay) {
                result = Object.freeze({
                  kind: 'COMMIT_PERSISTED' as const,
                  receipt: transactionReplay,
                  replayed: true,
                });
                return;
              }
              if (
                pageSnapshotHash(input.candidate) !== authorization.baseRevision
              ) {
                fail(
                  'DESIGN_AGENT_COMMIT_FENCE_STALE',
                  'canonical base revision changed before the atomic transaction',
                );
              }
              const candidateResult = executePreparedAcceptedCandidateCommit(
                prepared,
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
                candidateResult.receipt.operationHash !==
                  authorization.patchHash
              ) {
                fail(
                  'DESIGN_AGENT_COMMIT_FENCE_STALE',
                  'candidate commit did not preserve the authorized fences',
                );
              }
              const persistedAt = new Date().toISOString();
              const receipt = createDesignAgentCommitReceipt({
                authorization,
                committedRevision:
                  candidateResult.receipt.committedSnapshotHash,
                persistedAt,
                candidateCommitReceipt: candidateResult.receipt,
              });
              const ledger = designAgentCommitLedgerFor(
                input.candidate.workspace,
              );
              const checkpoint = ledger.checkpoint(receipt);
              scope.onRollback(() => ledger.restore(checkpoint));
              ledger.writeSuccess(receipt);
              result = Object.freeze({
                kind: 'COMMIT_PERSISTED' as const,
                receipt,
                replayed: false,
              });
            }, scope.origin);
            if (!result) {
              fail(
                'INVALID_DESIGN_AGENT_COMMIT',
                'atomic transaction produced no result',
              );
            }
            return result;
          },
        );
        if (!action.ok) {
          throw action.error.cause ?? new Error(action.error.message);
        }
        return action.value;
      },
    );
  } catch (cause) {
    return rejection(cause);
  }
}

export function commitDesignAgentTransaction(
  input: CommitDesignAgentTransactionInputV1,
): Promise<CommitDesignAgentTransactionResultV1> {
  return commitDesignAgentTransactionInternal(input);
}

export function readDesignAgentCommitReceipt(
  workspace: WorkspaceDoc,
  lookup: DesignAgentCommitReceiptLookupV1,
): DesignAgentCommitReceiptV1 | null {
  return designAgentCommitLedgerFor(workspace).readReceipt(lookup);
}

/** @internal Direct-module fault seam; intentionally absent from barrels. */
export function commitDesignAgentTransactionForTesting(
  input: CommitDesignAgentTransactionInputV1,
  seam: DesignAgentCommitTestSeam,
): Promise<CommitDesignAgentTransactionResultV1> {
  return commitDesignAgentTransactionInternal(input, seam);
}
