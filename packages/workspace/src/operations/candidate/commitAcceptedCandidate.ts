import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { ActionQueue } from '../../atomic/ActionQueue';
import { WorkspaceDoc } from '../../doc/WorkspaceDoc';
import type { WorkspacePage } from '../../doc/WorkspacePage';
import { PAGE_EMPTY_CANVAS_INTRO_PENDING } from '../../doc/pageKeys';
import { PAGES } from '../../doc/workspaceRoots';
import {
  isCanonicalWorkspaceActionRunnerFor,
  WorkspaceActionRunner,
} from '../../mutations/WorkspaceActionRunner';
import type { WorkspaceActionScope } from '../../mutations/WorkspaceActionScope';
import {
  createCandidateImmutableResourceContext,
  executePreparedCandidateOperations,
  prepareCandidateOperationExecution,
  type CandidateDiagnostic,
  type CandidateExecutionTestSeam,
  type CandidateImmutableResourceContext,
} from './applyCandidateOperations';
import {
  CandidateAuthorityError,
  parseCandidateAuthority,
} from './candidateAuthority';
import {
  CandidateCommitContractError,
  hashCandidateCommitCapability,
  hashCandidateCommitDependencyReadSet,
  hashCandidateCommitDependencyState,
  parseCandidateCommitCapability,
  parseCandidateCommitDependencyReadSet,
  parseCandidateCommitDependencyState,
  parseCandidateCommitReceipt,
  parseCandidateCommitReceiptEvidence,
  type CandidateCommitCapabilityV1,
  type CandidateCommitDependencyReadSetV1,
  type CandidateCommitDependencyStateV1,
  type CandidateCommitReceiptEvidenceV1,
  type CandidateCommitReceiptV1,
} from './candidateCommitContracts';
import {
  hashCandidateCommitIdempotencyKey,
  candidateCommitLedgerFor,
  CandidateCommitLedgerError,
} from './candidateCommitLedger';
import {
  hashCandidateCommitPlacementState,
  hashCandidateCommitRelevantTarget,
} from './candidateCommitFingerprints';
import { parseCandidateOperations } from './candidateOperation';
import {
  CandidatePlacementContractError,
  guardFromCandidatePlacementBinding,
  hashCandidateOperations,
  hashCandidatePlacementBinding,
  parseCandidatePlacementAuthorization,
  parseCandidatePlacementBinding,
  type CandidatePlacementAuthorizationV1,
  type CandidatePlacementBindingV1,
} from './candidatePlacementContracts';
import { hashCandidatePlacementOperations } from './candidatePlacementFingerprints';
import { CandidatePlacementError } from './candidatePlacementExecution';
import {
  issuePostInsertEditCaptureBaselineAuthority,
  postInsertEditCaptureBaselineAuthorityFor,
  type PostInsertEditCaptureBaselineAuthority,
} from './postInsertEditCaptureBaseline';

export interface CandidateCommitDependencyAuthority {
  readonly readCurrent: (
    readSet: CandidateCommitDependencyReadSetV1,
  ) => unknown;
}

export interface CommitAcceptedCandidateInput {
  readonly workspace: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly logicalPageId: string;
  readonly capability: unknown;
  readonly authorization: unknown;
  readonly placementBinding: unknown;
  readonly operations: unknown;
  readonly resources: CandidateImmutableResourceContext;
  readonly dependencyReadSet: unknown;
  readonly dependencyAuthority: CandidateCommitDependencyAuthority;
  readonly receiptEvidence: unknown;
  readonly commitIdempotencyKey: string;
  readonly runner?: WorkspaceActionRunner;
}

export type CandidateCommitFailureCode =
  | 'invalid-commit-contract'
  | 'operation-hash-mismatch'
  | 'placement-operation-hash-mismatch'
  | 'placement-binding-hash-mismatch'
  | 'dependency-read-set-hash-mismatch'
  | 'idempotency-conflict'
  | 'capability-used'
  | 'capability-expired'
  | 'workspace-mismatch'
  | 'relevant-target-stale'
  | 'dependency-state-stale'
  | 'placement-state-stale'
  | 'dependency-authority-unavailable'
  | 'corrupt-commit-ledger'
  | 'commit-ledger-conflict'
  | CandidateDiagnostic['code'];

export interface CandidateCommitDiagnostic {
  readonly code: CandidateCommitFailureCode;
  readonly operationIndex: number | null;
  readonly message: string;
}

export type CommitAcceptedCandidateResult =
  | {
      readonly ok: true;
      readonly receipt: CandidateCommitReceiptV1;
      readonly replayed: boolean;
      /** Process-local only and non-enumerable; never part of a wire receipt. */
      readonly captureBaselineAuthority: PostInsertEditCaptureBaselineAuthority | null;
    }
  | {
      readonly ok: false;
      readonly stale: boolean;
      readonly diagnostic: CandidateCommitDiagnostic;
    };

/** @internal Deterministic fault/ordering observations for commit tests only. */
interface CandidateCommitTestSeam extends Pick<
  CandidateExecutionTestSeam,
  'onDryRunWorkspaceCreated' | 'afterDryRunOperationApplied'
> {
  readonly beforeTargetCommit?: () => void | Promise<void>;
  readonly afterTargetOperationApplied?: (operationIndex: number) => void;
}

interface ParsedCommitInput {
  readonly workspace: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly logicalPageId: string;
  readonly capability: CandidateCommitCapabilityV1;
  readonly capabilityHash: string;
  readonly authorization: CandidatePlacementAuthorizationV1;
  readonly placementBinding: CandidatePlacementBindingV1;
  readonly operations: ReturnType<typeof parseCandidateOperations>;
  readonly resources: CandidateImmutableResourceContext;
  readonly dependencyReadSet: CandidateCommitDependencyReadSetV1;
  readonly readDependencyState: () => unknown;
  readonly receiptEvidence: CandidateCommitReceiptEvidenceV1;
  readonly commitIdempotencyKey: string;
  readonly runner: WorkspaceActionRunner;
}

/**
 * Package-internal opaque capability used by the v0.2 atomic bundle writer.
 * It exposes no mutable plan and is deliberately absent from public barrels.
 */
export interface PreparedAcceptedCandidateCommit {
  readonly kind: 'prepared-accepted-candidate-commit';
}

interface StoredPreparedAcceptedCandidateCommit {
  readonly input: ParsedCommitInput;
  readonly prepared: Awaited<
    ReturnType<typeof prepareCandidateOperationExecution>
  > | null;
}

const PREPARED_ACCEPTED_COMMITS = new WeakMap<
  PreparedAcceptedCandidateCommit,
  StoredPreparedAcceptedCandidateCommit
>();

const COMMIT_INPUT_REQUIRED_KEYS = Object.freeze([
  'workspace',
  'page',
  'logicalPageId',
  'capability',
  'authorization',
  'placementBinding',
  'operations',
  'resources',
  'dependencyReadSet',
  'dependencyAuthority',
  'receiptEvidence',
  'commitIdempotencyKey',
] as const);
const COMMIT_INPUT_KEYS = new Set<string>([
  ...COMMIT_INPUT_REQUIRED_KEYS,
  'runner',
]);
const IMMUTABLE_RESOURCE_KEYS = Object.freeze([
  'snapshot',
  'snapshotHash',
  'resources',
  'resourceBundleHash',
] as const);

class CandidateCommitError extends Error {
  readonly code: CandidateCommitFailureCode;
  readonly stale: boolean;
  readonly operationIndex: number | null;

  constructor(
    code: CandidateCommitFailureCode,
    message: string,
    options: {
      readonly stale?: boolean;
      readonly operationIndex?: number | null;
    } = {},
  ) {
    super(message);
    this.name = 'CandidateCommitError';
    this.code = code;
    this.stale = options.stale ?? false;
    this.operationIndex = options.operationIndex ?? null;
  }
}

const COMMIT_QUEUES = new WeakMap<WorkspaceDoc, ActionQueue>();
const KNOWN_EXECUTOR_CODES = new Set<CandidateDiagnostic['code']>([
  'invalid-operation',
  'invalid-reference',
  'frozen-definition',
  'duplicate-id',
  'incompatible-target',
  'authority-violation',
  'apply-failed',
  'invalid-placement-contract',
  'stale-placement-target',
  'invalid-root-binding',
  'placement-authority-violation',
  'placement-replay-mismatch',
]);

function queueFor(workspace: WorkspaceDoc): ActionQueue {
  const existing = COMMIT_QUEUES.get(workspace);
  if (existing) return existing;
  const queue = new ActionQueue();
  COMMIT_QUEUES.set(workspace, queue);
  return queue;
}

function fail(
  code: CandidateCommitFailureCode,
  message: string,
  options?: {
    readonly stale?: boolean;
    readonly operationIndex?: number | null;
  },
): never {
  throw new CandidateCommitError(code, message, options);
}

function safeErrorMessage(cause: unknown, fallback: string): string {
  try {
    if (cause instanceof Error && typeof cause.message === 'string') {
      return cause.message;
    }
  } catch {
    // Hostile proxies and cross-realm thrown values get the closed fallback.
  }
  return fallback;
}

function snapshotCommitInput(input: unknown): CommitAcceptedCandidateInput {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    fail('invalid-commit-contract', 'commit input must be an object');
  }
  const descriptors = Object.getOwnPropertyDescriptors(input);
  const ownKeys = Reflect.ownKeys(input);
  if (
    ownKeys.some(
      (key) => typeof key !== 'string' || !COMMIT_INPUT_KEYS.has(key),
    ) ||
    COMMIT_INPUT_REQUIRED_KEYS.some((key) => !(key in descriptors))
  ) {
    fail('invalid-commit-contract', 'commit input has an invalid field set');
  }
  const values: Record<string, unknown> = Object.create(null);
  for (const key of ownKeys) {
    if (typeof key !== 'string') continue;
    const descriptor = descriptors[key];
    if (!descriptor || !('value' in descriptor)) {
      fail(
        'invalid-commit-contract',
        `commit input.${key} must be a data property`,
      );
    }
    values[key] = descriptor.value;
  }
  return Object.freeze(values) as unknown as CommitAcceptedCandidateInput;
}

function bindDependencyAuthority(
  input: unknown,
): (readSet: CandidateCommitDependencyReadSetV1) => unknown {
  if (
    input === null ||
    (typeof input !== 'object' && typeof input !== 'function')
  ) {
    fail('invalid-commit-contract', 'dependencyAuthority must be an object');
  }
  const descriptor = Object.getOwnPropertyDescriptor(input, 'readCurrent');
  if (
    !descriptor ||
    !('value' in descriptor) ||
    typeof descriptor.value !== 'function'
  ) {
    fail(
      'invalid-commit-contract',
      'dependencyAuthority.readCurrent must be a synchronous data-property function',
    );
  }
  return descriptor.value.bind(input) as (
    readSet: CandidateCommitDependencyReadSetV1,
  ) => unknown;
}

function snapshotImmutableResources(
  input: unknown,
): CandidateImmutableResourceContext {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    fail('invalid-commit-contract', 'resources must be an object');
  }
  const descriptors = Object.getOwnPropertyDescriptors(input);
  const ownKeys = Reflect.ownKeys(input);
  if (
    ownKeys.length !== IMMUTABLE_RESOURCE_KEYS.length ||
    ownKeys.some(
      (key) =>
        typeof key !== 'string' ||
        !IMMUTABLE_RESOURCE_KEYS.includes(
          key as (typeof IMMUTABLE_RESOURCE_KEYS)[number],
        ),
    )
  ) {
    fail('invalid-commit-contract', 'resources has an invalid field set');
  }
  const values: Record<string, unknown> = Object.create(null);
  for (const key of IMMUTABLE_RESOURCE_KEYS) {
    const descriptor = descriptors[key];
    if (!descriptor || !('value' in descriptor)) {
      fail(
        'invalid-commit-contract',
        `resources.${key} must be a data property`,
      );
    }
    values[key] = descriptor.value;
  }
  const normalized = createCandidateImmutableResourceContext({
    snapshot: values.snapshot,
    resources: values.resources,
  });
  if (
    values.snapshotHash !== normalized.snapshotHash ||
    values.resourceBundleHash !== normalized.resourceBundleHash
  ) {
    fail(
      'invalid-commit-contract',
      'resources hash does not match its payload',
    );
  }
  return normalized;
}

function staticParse(input: CommitAcceptedCandidateInput): ParsedCommitInput {
  try {
    const workspace = input.workspace;
    const page = input.page;
    if (!(workspace instanceof WorkspaceDoc)) {
      fail('invalid-commit-contract', 'workspace must be a WorkspaceDoc');
    }
    if (!page || workspace.getPage(page.id) !== page) {
      fail(
        'invalid-commit-contract',
        'page must belong to the supplied workspace',
      );
    }
    const capability = parseCandidateCommitCapability(input.capability);
    const authorization = parseCandidatePlacementAuthorization(
      input.authorization,
    );
    const placementBinding = parseCandidatePlacementBinding(
      input.placementBinding,
    );
    const operations = parseCandidateOperations(input.operations);
    const dependencyReadSet = parseCandidateCommitDependencyReadSet(
      input.dependencyReadSet,
    );
    for (const dependency of dependencyReadSet.entries) {
      const ref = dependency.ref;
      const owner = capability.contextRef;
      if (
        ref.tenantId !== owner.tenantId ||
        ref.workspaceId !== owner.workspaceId ||
        ref.ownerId !== owner.ownerId ||
        ref.runId !== owner.runId ||
        Date.parse(ref.expiresAt) < Date.parse(capability.expiresAt)
      ) {
        fail(
          'invalid-commit-contract',
          'dependency read set must share capability owner scope and lifetime',
        );
      }
    }
    const resources = snapshotImmutableResources(input.resources);
    const receiptEvidence = parseCandidateCommitReceiptEvidence(
      input.receiptEvidence,
    );
    hashCandidateCommitIdempotencyKey(input.commitIdempotencyKey);
    const readCurrent = bindDependencyAuthority(input.dependencyAuthority);

    const operationHash = hashCandidateOperations(operations);
    if (operationHash !== capability.operationHash) {
      fail(
        'operation-hash-mismatch',
        'Candidate operation hash does not match the commit capability',
      );
    }
    const placementOperations = operations.filter(
      (operation) => operation.kind === 'placeCandidateRoot',
    );
    const placementOperationHash =
      hashCandidatePlacementOperations(placementOperations);
    if (placementOperationHash !== capability.placementOperationHash) {
      fail(
        'placement-operation-hash-mismatch',
        'Candidate placement operation hash does not match the commit capability',
      );
    }
    if (
      placementBinding.placementOperationHash !== placementOperationHash ||
      placementBinding.authorizationHash !== authorization.authorizationHash ||
      hashCandidatePlacementBinding(placementBinding) !==
        capability.placementBindingHash
    ) {
      fail(
        'placement-binding-hash-mismatch',
        'Candidate placement binding does not match the commit capability',
      );
    }
    if (
      hashCandidateCommitDependencyReadSet(dependencyReadSet) !==
      capability.dependencyReadSetHash
    ) {
      fail(
        'dependency-read-set-hash-mismatch',
        'Candidate dependency read-set hash does not match the commit capability',
      );
    }
    if (
      typeof input.logicalPageId !== 'string' ||
      input.logicalPageId.length === 0 ||
      input.logicalPageId !== page.id ||
      (authorization.target.kind === 'top-level-canvas' &&
        authorization.target.pageId !== input.logicalPageId)
    ) {
      fail(
        'invalid-commit-contract',
        'logicalPageId must match the workspace page and top-level placement target',
      );
    }
    if (
      input.runner !== undefined &&
      !isCanonicalWorkspaceActionRunnerFor(input.runner, workspace)
    ) {
      fail(
        'invalid-commit-contract',
        'runner must be attached to the supplied workspace',
      );
    }

    return Object.freeze({
      workspace,
      page,
      logicalPageId: input.logicalPageId,
      capability,
      capabilityHash: hashCandidateCommitCapability(capability),
      authorization,
      placementBinding,
      operations,
      resources,
      dependencyReadSet,
      readDependencyState: () => readCurrent(dependencyReadSet),
      receiptEvidence,
      commitIdempotencyKey: input.commitIdempotencyKey,
      runner:
        input.runner ??
        new WorkspaceActionRunner(workspace, {
          ownerId: 'candidate-commit',
        }),
    });
  } catch (cause) {
    if (cause instanceof CandidateCommitError) throw cause;
    throw new CandidateCommitError(
      'invalid-commit-contract',
      safeErrorMessage(cause, 'Candidate commit input is invalid'),
    );
  }
}

function success(
  receipt: CandidateCommitReceiptV1,
  replayed: boolean,
  captureBaselineAuthority: PostInsertEditCaptureBaselineAuthority | null = null,
): Extract<CommitAcceptedCandidateResult, { readonly ok: true }> {
  const result = { ok: true as const, receipt, replayed } as Extract<
    CommitAcceptedCandidateResult,
    { readonly ok: true }
  >;
  Object.defineProperty(result, 'captureBaselineAuthority', {
    configurable: false,
    enumerable: false,
    value: captureBaselineAuthority,
    writable: false,
  });
  return Object.freeze(result);
}

function failureUnsafe(
  cause: unknown,
  fallbackMessage?: string,
): CommitAcceptedCandidateResult {
  let diagnostic: CandidateCommitDiagnostic;
  let stale = false;
  if (cause instanceof CandidateCommitError) {
    stale = cause.stale;
    diagnostic = {
      code: cause.code,
      operationIndex: cause.operationIndex,
      message: cause.message,
    };
  } else if (cause instanceof CandidateCommitLedgerError) {
    diagnostic = {
      code: cause.code,
      operationIndex: null,
      message: cause.message,
    };
  } else if (
    cause instanceof CandidateCommitContractError ||
    cause instanceof CandidatePlacementContractError
  ) {
    diagnostic = {
      code: 'invalid-commit-contract',
      operationIndex: cause.operationIndex,
      message: cause.message,
    };
  } else if (
    cause instanceof CandidateAuthorityError ||
    cause instanceof CandidatePlacementError
  ) {
    stale =
      cause instanceof CandidatePlacementError &&
      cause.code === 'stale-placement-target';
    diagnostic = {
      code: cause.code,
      operationIndex: cause.operationIndex,
      message: cause.message,
    };
  } else {
    let code: CandidateCommitFailureCode = 'apply-failed';
    let operationIndex: number | null = null;
    let message =
      fallbackMessage ?? safeErrorMessage(cause, 'Candidate commit failed');
    try {
      const candidate = cause as {
        readonly code?: unknown;
        readonly operationIndex?: unknown;
        readonly message?: unknown;
      } | null;
      if (
        candidate &&
        typeof candidate.code === 'string' &&
        KNOWN_EXECUTOR_CODES.has(candidate.code as CandidateDiagnostic['code'])
      ) {
        code = candidate.code as CandidateDiagnostic['code'];
      }
      if (
        candidate &&
        (candidate.operationIndex === null ||
          Number.isSafeInteger(candidate.operationIndex))
      ) {
        operationIndex = candidate.operationIndex as number | null;
      }
      if (
        fallbackMessage === undefined &&
        candidate &&
        typeof candidate.message === 'string'
      ) {
        message = candidate.message;
      }
    } catch {
      // Keep the closed generic diagnostic for hostile thrown values.
    }
    diagnostic = {
      code,
      operationIndex,
      message,
    };
  }
  return Object.freeze({
    ok: false,
    stale,
    diagnostic: Object.freeze(diagnostic),
  });
}

function failure(
  cause: unknown,
  fallbackMessage?: string,
): CommitAcceptedCandidateResult {
  try {
    return failureUnsafe(cause, fallbackMessage);
  } catch {
    return Object.freeze({
      ok: false,
      stale: false,
      diagnostic: Object.freeze({
        code: 'apply-failed',
        operationIndex: null,
        message: fallbackMessage ?? 'Candidate commit failed',
      }),
    });
  }
}

function assertReplayMatches(
  receipt: CandidateCommitReceiptV1,
  input: ParsedCommitInput,
): void {
  const expectedRootIds = input.placementBinding.rootBindings.map(
    ({ candidateRootNodeId }) => candidateRootNodeId,
  );
  const expectedParentIds =
    input.authorization.target.kind === 'child-slot'
      ? [input.authorization.target.parentId]
      : [];
  if (
    receipt.decisionHash !== input.capability.decisionHash ||
    receipt.operationHash !== input.capability.operationHash ||
    receipt.placementOperationHash !==
      input.capability.placementOperationHash ||
    receipt.copyRiskDecisionHash !==
      input.receiptEvidence.copyRiskDecisionHash ||
    receipt.disciplinePolicyHash !==
      input.receiptEvidence.disciplinePolicyHash ||
    !sameStrings(receipt.createdRootNodeIds, expectedRootIds) ||
    !sameStrings(receipt.touchedParentNodeIds, expectedParentIds)
  ) {
    fail(
      'corrupt-commit-ledger',
      'Stored candidate receipt is inconsistent with its capability hash',
    );
  }
}

function readReplay(input: ParsedCommitInput): CandidateCommitReceiptV1 | null {
  const receipt = candidateCommitLedgerFor(input.workspace).readReceipt(
    input.commitIdempotencyKey,
  );
  if (!receipt) return null;
  if (receipt.capabilityHash !== input.capabilityHash) {
    fail(
      'idempotency-conflict',
      'Commit idempotency key already belongs to another capability',
    );
  }
  assertReplayMatches(receipt, input);
  return receipt;
}

function observeDependencyState(
  input: ParsedCommitInput,
): CandidateCommitDependencyStateV1 {
  let raw: unknown;
  try {
    raw = input.readDependencyState();
  } catch (cause) {
    fail(
      'dependency-authority-unavailable',
      `Dependency authority failed: ${safeErrorMessage(cause, 'unavailable')}`,
    );
  }
  let asynchronousResult = false;
  try {
    if (raw instanceof Promise) {
      void Promise.prototype.then.call(raw, undefined, () => undefined);
      asynchronousResult = true;
    }
    if (
      raw !== null &&
      (typeof raw === 'object' || typeof raw === 'function')
    ) {
      const thenDescriptor = Object.getOwnPropertyDescriptor(raw, 'then');
      if (thenDescriptor) {
        asynchronousResult = true;
      }
    }
  } catch (cause) {
    fail(
      'dependency-authority-unavailable',
      `Dependency authority result inspection failed: ${safeErrorMessage(
        cause,
        'invalid result',
      )}`,
    );
  }
  if (asynchronousResult) {
    fail(
      'dependency-authority-unavailable',
      'Dependency authority must return synchronous state',
    );
  }
  try {
    return parseCandidateCommitDependencyState(raw, input.dependencyReadSet);
  } catch (cause) {
    fail(
      'dependency-authority-unavailable',
      safeErrorMessage(cause, 'Dependency authority returned invalid state'),
    );
  }
}

function pageSnapshotHash(page: WorkspacePage): string {
  return hashNativeSceneSnapshot(
    encodeNativeSceneSnapshot(page.sceneGraph, page.sceneGraph.getRootIds()),
  );
}

function sameStrings(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function executeAcceptedCandidateCommitInCurrentTransaction(
  input: ParsedCommitInput,
  prepared: Awaited<
    ReturnType<typeof prepareCandidateOperationExecution>
  > | null,
  scope: WorkspaceActionScope,
  seam: CandidateCommitTestSeam | undefined,
): Extract<CommitAcceptedCandidateResult, { readonly ok: true }> {
  const replay = readReplay(input);
  if (replay) return success(replay, true);
  if (!prepared) {
    fail(
      'corrupt-commit-ledger',
      'Prepared candidate replay disappeared before the atomic transaction',
    );
  }
  if (
    input.workspace.getWorkspaceId() !== input.capability.contextRef.workspaceId
  ) {
    fail(
      'workspace-mismatch',
      'Commit capability does not belong to the target workspace',
    );
  }
  const now = Date.now();
  if (!Number.isFinite(now)) {
    fail('invalid-commit-contract', 'Commit clock returned a non-finite value');
  }
  if (Date.parse(input.capability.expiresAt) <= now) {
    fail('capability-expired', 'Commit capability has expired', {
      stale: true,
    });
  }

  const ledger = candidateCommitLedgerFor(input.workspace);
  if (ledger.readNonce(input.capability.singleUseNonceHash) !== null) {
    fail(
      'capability-used',
      'Commit capability nonce has already been consumed',
      { stale: true },
    );
  }
  const relevantTargetHash = hashCandidateCommitRelevantTarget({
    graph: input.page.sceneGraph,
    logicalPageId: input.logicalPageId,
    authorization: input.authorization,
  });
  if (relevantTargetHash !== input.capability.expectedRelevantTargetHash) {
    fail('relevant-target-stale', 'Relevant placement target has changed', {
      stale: true,
    });
  }

  const dependencyState = observeDependencyState(input);
  if (
    dependencyState.entries.some(({ state }) => state !== 'authorized') ||
    hashCandidateCommitDependencyState(
      dependencyState,
      input.dependencyReadSet,
    ) !== input.capability.expectedDependencyStateHash
  ) {
    fail('dependency-state-stale', 'Candidate dependency state has changed', {
      stale: true,
    });
  }
  const placementStateHash = hashCandidateCommitPlacementState({
    graph: input.page.sceneGraph,
    logicalPageId: input.logicalPageId,
    authorization: input.authorization,
    placementBinding: input.placementBinding,
    operations: input.operations,
  });
  if (placementStateHash !== input.capability.expectedPlacementStateHash) {
    fail('placement-state-stale', 'Candidate placement state has changed', {
      stale: true,
    });
  }

  const checkpoint = ledger.checkpoint({
    commitIdempotencyKey: input.commitIdempotencyKey,
    nonceHash: input.capability.singleUseNonceHash,
  });
  scope.onRollback(() => ledger.restore(checkpoint));
  let previousSnapshotHash: string | undefined;
  const execution = executePreparedCandidateOperations(prepared, {
    beforeExecute: () => {
      previousSnapshotHash = pageSnapshotHash(input.page);
    },
    afterOperationApplied: seam?.afterTargetOperationApplied,
  });
  // First-node insertion normally schedules this page-local marker cleanup
  // from a Yjs observer after the write. The canonical commit owns the whole
  // transition, so settle it inside the same outer transaction instead.
  const yPage = input.workspace.ydoc
    .getMap<import('yjs').Map<unknown>>(PAGES)
    .get(input.page.id);
  yPage?.delete(PAGE_EMPTY_CANVAS_INTRO_PENDING);
  if (!previousSnapshotHash) {
    fail(
      'apply-failed',
      'Candidate executor did not expose its validated boundary',
    );
  }
  const boundRootIds = input.placementBinding.rootBindings.map(
    ({ candidateRootNodeId }) => candidateRootNodeId,
  );
  if (!sameStrings(execution.rootIds, boundRootIds)) {
    fail(
      'invalid-root-binding',
      'Committed candidate roots do not match the placement binding',
    );
  }
  // Receipt snapshot fields describe the actual live transition. They
  // intentionally may differ from the binder's frozen post-placement
  // provenance hash when an edit outside the exact CAS slice survived.
  const committedSnapshotHash = pageSnapshotHash(input.page);
  const touchedParentNodeIds =
    input.authorization.target.kind === 'child-slot'
      ? [input.authorization.target.parentId]
      : [];
  const receipt = parseCandidateCommitReceipt({
    commitId: crypto.randomUUID(),
    commitIdempotencyKey: input.commitIdempotencyKey,
    capabilityHash: input.capabilityHash,
    decisionHash: input.capability.decisionHash,
    operationHash: input.capability.operationHash,
    placementOperationHash: input.capability.placementOperationHash,
    copyRiskDecisionHash: input.receiptEvidence.copyRiskDecisionHash,
    disciplinePolicyHash: input.receiptEvidence.disciplinePolicyHash,
    previousSnapshotHash,
    committedSnapshotHash,
    createdRootNodeIds: boundRootIds,
    touchedParentNodeIds,
    undoGroupId: scope.origin.actionId,
  });
  ledger.writeSuccess({
    receipt,
    nonceHash: input.capability.singleUseNonceHash,
  });
  return success(receipt, false);
}

/** @internal Direct-module seam for the sole v0.2 atomic bundle writer. */
export async function prepareAcceptedCandidateCommit(
  rawInput: CommitAcceptedCandidateInput,
  seam?: Pick<
    CandidateCommitTestSeam,
    | 'onDryRunWorkspaceCreated'
    | 'afterDryRunOperationApplied'
    | 'beforeTargetCommit'
  >,
): Promise<PreparedAcceptedCandidateCommit> {
  const input = staticParse(snapshotCommitInput(rawInput));
  const replay = readReplay(input);
  let prepared: StoredPreparedAcceptedCandidateCommit['prepared'] = null;
  if (!replay) {
    if (
      input.workspace.getWorkspaceId() !==
      input.capability.contextRef.workspaceId
    ) {
      fail(
        'workspace-mismatch',
        'Commit capability does not belong to the target workspace',
      );
    }
    const now = Date.now();
    if (!Number.isFinite(now)) {
      fail(
        'invalid-commit-contract',
        'Commit clock returned a non-finite value',
      );
    }
    if (Date.parse(input.capability.expiresAt) <= now) {
      fail('capability-expired', 'Commit capability has expired', {
        stale: true,
      });
    }
    if (
      candidateCommitLedgerFor(input.workspace).readNonce(
        input.capability.singleUseNonceHash,
      ) !== null
    ) {
      fail(
        'capability-used',
        'Commit capability nonce has already been consumed',
        { stale: true },
      );
    }
    prepared = await prepareCandidateOperationExecution(
      {
        workspace: input.workspace,
        page: input.page,
        logicalPageId: input.logicalPageId,
        resources: input.resources,
        operations: input.operations,
        authority: parseCandidateAuthority({
          mode: 'candidate-place',
          authorization: input.authorization,
          guard: guardFromCandidatePlacementBinding(input.placementBinding),
        }),
      },
      seam,
    );
    await seam?.beforeTargetCommit?.();
  }
  const capability = Object.freeze({
    kind: 'prepared-accepted-candidate-commit' as const,
  });
  PREPARED_ACCEPTED_COMMITS.set(capability, { input, prepared });
  return capability;
}

/** @internal Must run inside one caller-owned WorkspaceDoc transaction. */
export function executePreparedAcceptedCandidateCommit(
  capability: PreparedAcceptedCandidateCommit,
  scope: WorkspaceActionScope,
  seam?: Pick<CandidateCommitTestSeam, 'afterTargetOperationApplied'>,
): Extract<CommitAcceptedCandidateResult, { readonly ok: true }> {
  const stored = PREPARED_ACCEPTED_COMMITS.get(capability);
  if (!stored) {
    fail(
      'invalid-commit-contract',
      'Prepared accepted candidate commit is unknown or already consumed',
    );
  }
  PREPARED_ACCEPTED_COMMITS.delete(capability);
  return executeAcceptedCandidateCommitInCurrentTransaction(
    stored.input,
    stored.prepared,
    scope,
    seam,
  );
}

/** @internal Shares the exact legacy/v0.2 per-document serialization lane. */
export function serializeAcceptedCandidateCommit<T>(
  workspace: WorkspaceDoc,
  task: () => T | Promise<T>,
): Promise<T> {
  return queueFor(workspace).enqueue(task);
}

function runCommitAction(
  input: ParsedCommitInput,
  prepared: Awaited<ReturnType<typeof prepareCandidateOperationExecution>>,
  seam: CandidateCommitTestSeam | undefined,
): Promise<CommitAcceptedCandidateResult> {
  return input.runner
    .run('Apply AI design', (_mutation, scope) => {
      let actionResult: CommitAcceptedCandidateResult | undefined;
      input.workspace.ydoc.transact(() => {
        actionResult = executeAcceptedCandidateCommitInCurrentTransaction(
          input,
          prepared,
          scope,
          seam,
        );
      }, scope.origin);
      if (!actionResult) {
        fail('apply-failed', 'Candidate commit transaction produced no result');
      }
      return actionResult;
    })
    .then((result) => {
      if (!result.ok) {
        return failure(
          result.error.cause ?? result.error,
          result.error.message,
        );
      }
      const committed = result.value;
      if (!committed.ok) return committed;
      try {
        const captureBaselineAuthority = committed.replayed
          ? postInsertEditCaptureBaselineAuthorityFor(
              input.workspace,
              committed.receipt,
            )
          : issuePostInsertEditCaptureBaselineAuthority(
              input.workspace,
              committed.receipt,
            );
        return success(
          committed.receipt,
          committed.replayed,
          captureBaselineAuthority,
        );
      } catch {
        // The candidate commit is already durable. A missing process-local
        // capture authority may disable capture but must not rewrite success.
        return success(committed.receipt, committed.replayed);
      }
    });
}

async function commitParsed(
  input: ParsedCommitInput,
  seam: CandidateCommitTestSeam | undefined,
): Promise<CommitAcceptedCandidateResult> {
  try {
    const replay = readReplay(input);
    if (replay) {
      return success(
        replay,
        true,
        postInsertEditCaptureBaselineAuthorityFor(input.workspace, replay),
      );
    }
    if (
      input.workspace.getWorkspaceId() !==
      input.capability.contextRef.workspaceId
    ) {
      fail(
        'workspace-mismatch',
        'Commit capability does not belong to the target workspace',
      );
    }
    const now = Date.now();
    if (!Number.isFinite(now)) {
      fail(
        'invalid-commit-contract',
        'Commit clock returned a non-finite value',
      );
    }
    if (Date.parse(input.capability.expiresAt) <= now) {
      fail('capability-expired', 'Commit capability has expired', {
        stale: true,
      });
    }
    if (
      candidateCommitLedgerFor(input.workspace).readNonce(
        input.capability.singleUseNonceHash,
      ) !== null
    ) {
      fail(
        'capability-used',
        'Commit capability nonce has already been consumed',
        {
          stale: true,
        },
      );
    }

    const prepared = await prepareCandidateOperationExecution(
      {
        workspace: input.workspace,
        page: input.page,
        logicalPageId: input.logicalPageId,
        resources: input.resources,
        operations: input.operations,
        authority: parseCandidateAuthority({
          mode: 'candidate-place',
          authorization: input.authorization,
          guard: guardFromCandidatePlacementBinding(input.placementBinding),
        }),
      },
      seam,
    );
    await seam?.beforeTargetCommit?.();
    return await runCommitAction(input, prepared, seam);
  } catch (cause) {
    return failure(cause);
  }
}

async function commitAcceptedCandidateInternal(
  input: CommitAcceptedCandidateInput,
  seam?: CandidateCommitTestSeam,
): Promise<CommitAcceptedCandidateResult> {
  let parsed: ParsedCommitInput;
  try {
    parsed = staticParse(snapshotCommitInput(input));
  } catch (cause) {
    return failure(cause);
  }
  return queueFor(parsed.workspace).enqueue(() => commitParsed(parsed, seam));
}

export function commitAcceptedCandidate(
  input: CommitAcceptedCandidateInput,
): Promise<CommitAcceptedCandidateResult> {
  return commitAcceptedCandidateInternal(input);
}

/** @internal Direct-module test entry; intentionally absent from public barrels. */
export function commitAcceptedCandidateForTesting(
  input: CommitAcceptedCandidateInput,
  seam: CandidateCommitTestSeam,
): Promise<CommitAcceptedCandidateResult> {
  return commitAcceptedCandidateInternal(input, seam);
}
