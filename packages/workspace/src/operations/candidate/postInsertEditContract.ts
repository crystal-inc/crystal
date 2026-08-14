import {
  canonicalJsonByteLength,
  cloneCanonicalJson,
  deepFreeze,
  hashCanonicalJsonValue,
} from '@repo/shared';

export const POST_INSERT_EDIT_CAPTURE_LIMITS = Object.freeze({
  maxAttributedNodes: 10_000,
  maxTransactions: 1_024,
  maxBatches: 64,
  transactionsPerBatch: 16,
  maxDurationMs: 30 * 60 * 1_000,
  maxBatchBytes: 64 * 1_024,
});

export const POST_INSERT_EDIT_CATEGORIES = Object.freeze([
  'content',
  'geometry',
  'layout',
  'style',
  'component',
  'variable',
  'metadata',
] as const);

export type PostInsertEditCategoryV1 =
  (typeof POST_INSERT_EDIT_CATEGORIES)[number];
export type PostInsertEditSourceV1 = 'direct' | 'undo' | 'redo';

export const POST_INSERT_EDIT_STOP_REASONS = Object.freeze([
  'explicit-close',
  'aborted',
  'workspace-destroyed',
  'root-deleted',
  'attributed-node-limit',
  'transaction-limit',
  'batch-limit',
  'duration-limit',
  'batch-byte-limit',
  'delivery-overflow',
  'invalid-clock',
  'internal-error',
] as const);

export type PostInsertEditStopReasonV1 =
  (typeof POST_INSERT_EDIT_STOP_REASONS)[number];

const BATCH_FIELDS = Object.freeze([
  'schemaVersion',
  'captureContractHash',
  'capturePolicyHash',
  'sessionId',
  'runId',
  'decisionHash',
  'receiptHash',
  'createdRootNodeIdsHash',
  'sequence',
  'transactionCount',
  'sourceCounts',
  'nodeCounts',
  'categoryCounts',
  'privacyProjectionBeforeHash',
  'privacyProjectionAfterHash',
  'startedElapsedMs',
  'endedElapsedMs',
  'truncated',
  'droppedTransactionCount',
  'stopReason',
  'batchHash',
] as const);

export const POST_INSERT_EDIT_BATCH_CONTRACT_DESCRIPTOR = deepFreeze({
  schemaVersion: 1 as const,
  categories: [...POST_INSERT_EDIT_CATEGORIES],
  sources: ['direct', 'undo', 'redo'] as const,
  stopReasons: [...POST_INSERT_EDIT_STOP_REASONS],
  limits: { ...POST_INSERT_EDIT_CAPTURE_LIMITS },
  fields: [...BATCH_FIELDS],
});

const CONTRACT_DOMAIN = 'post-insert-edit-batch-contract-v1';
const BATCH_DOMAIN = 'post-insert-edit-batch-v1';

export const POST_INSERT_EDIT_BATCH_CONTRACT_HASH = hashCanonicalJsonValue({
  domain: CONTRACT_DOMAIN,
  value: POST_INSERT_EDIT_BATCH_CONTRACT_DESCRIPTOR,
});

export interface PostInsertEditBatchV1 {
  readonly schemaVersion: 1;
  readonly captureContractHash: string;
  readonly capturePolicyHash: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly decisionHash: string;
  readonly receiptHash: string;
  readonly createdRootNodeIdsHash: string;
  readonly sequence: number;
  readonly transactionCount: number;
  readonly sourceCounts: Readonly<{
    direct: number;
    undo: number;
    redo: number;
  }>;
  readonly nodeCounts: Readonly<{
    added: number;
    removed: number;
    movedOrReparented: number;
    changed: number;
  }>;
  readonly categoryCounts: Readonly<Record<PostInsertEditCategoryV1, number>>;
  readonly privacyProjectionBeforeHash: string;
  readonly privacyProjectionAfterHash: string;
  readonly startedElapsedMs: number;
  readonly endedElapsedMs: number;
  readonly truncated: boolean;
  readonly droppedTransactionCount: number;
  readonly stopReason: PostInsertEditStopReasonV1 | null;
  readonly batchHash: string;
}

export class PostInsertEditContractError extends Error {
  readonly code = 'invalid-post-insert-edit-batch' as const;

  constructor(message = 'Invalid post-insert edit batch') {
    super(message);
    this.name = 'PostInsertEditContractError';
  }
}

type UnknownRecord = Record<string, unknown>;
const SHA256_PATTERN = /^sha256:[a-f0-9]{64}$/;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/;
const INTERNAL_CONTRACT_FAILURES = new WeakMap<object, string>();

function failContract(message: string): never {
  const failure = new Error();
  INTERNAL_CONTRACT_FAILURES.set(failure, message);
  throw failure;
}

function remintContractError(cause: unknown): PostInsertEditContractError {
  let message = 'Invalid post-insert edit batch';
  if (
    cause !== null &&
    (typeof cause === 'object' || typeof cause === 'function')
  ) {
    message = INTERNAL_CONTRACT_FAILURES.get(cause as object) ?? message;
  }
  return new PostInsertEditContractError(message);
}

function record(value: unknown): UnknownRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error();
  return value as UnknownRecord;
}

function exact(value: UnknownRecord, keys: readonly string[]): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    throw new Error();
  }
}

function safeCount(value: unknown, max = Number.MAX_SAFE_INTEGER): number {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < 0 ||
    (value as number) > max
  ) {
    throw new Error();
  }
  return value as number;
}

function digest(value: unknown): string {
  if (typeof value !== 'string' || !SHA256_PATTERN.test(value))
    throw new Error();
  return value;
}

function identifier(value: unknown): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value))
    throw new Error();
  return value;
}

function parseCounts(
  value: unknown,
  keys: readonly string[],
  max: number,
): UnknownRecord {
  const input = record(value);
  exact(input, keys);
  const output: UnknownRecord = {};
  for (const key of keys) output[key] = safeCount(input[key], max);
  return output;
}

function parseBody(
  value: UnknownRecord,
): Omit<PostInsertEditBatchV1, 'batchHash'> {
  if (value.schemaVersion !== 1) throw new Error();
  if (value.captureContractHash !== POST_INSERT_EDIT_BATCH_CONTRACT_HASH) {
    failContract('Post-insert edit contract hash mismatch');
  }
  const transactionCount = safeCount(
    value.transactionCount,
    POST_INSERT_EDIT_CAPTURE_LIMITS.transactionsPerBatch,
  );
  if (transactionCount < 1) throw new Error();
  const sourceCounts = parseCounts(
    value.sourceCounts,
    ['direct', 'undo', 'redo'],
    POST_INSERT_EDIT_CAPTURE_LIMITS.transactionsPerBatch,
  ) as {
    direct: number;
    undo: number;
    redo: number;
  };
  if (
    sourceCounts.direct + sourceCounts.undo + sourceCounts.redo !==
    transactionCount
  ) {
    throw new Error();
  }
  const maxBatchNodeCount =
    POST_INSERT_EDIT_CAPTURE_LIMITS.maxAttributedNodes *
    POST_INSERT_EDIT_CAPTURE_LIMITS.transactionsPerBatch;
  const nodeCounts = parseCounts(
    value.nodeCounts,
    ['added', 'removed', 'movedOrReparented', 'changed'],
    maxBatchNodeCount,
  ) as {
    added: number;
    removed: number;
    movedOrReparented: number;
    changed: number;
  };
  const categoryCounts = parseCounts(
    value.categoryCounts,
    POST_INSERT_EDIT_CATEGORIES,
    maxBatchNodeCount,
  ) as Record<PostInsertEditCategoryV1, number>;
  const startedElapsedMs = safeCount(
    value.startedElapsedMs,
    POST_INSERT_EDIT_CAPTURE_LIMITS.maxDurationMs,
  );
  const endedElapsedMs = safeCount(
    value.endedElapsedMs,
    POST_INSERT_EDIT_CAPTURE_LIMITS.maxDurationMs,
  );
  if (endedElapsedMs < startedElapsedMs) throw new Error();
  if (typeof value.truncated !== 'boolean') throw new Error();
  if (
    value.stopReason !== null &&
    !POST_INSERT_EDIT_STOP_REASONS.includes(
      value.stopReason as PostInsertEditStopReasonV1,
    )
  ) {
    throw new Error();
  }
  if ((value.stopReason !== null) !== value.truncated) throw new Error();
  return {
    schemaVersion: 1,
    captureContractHash: POST_INSERT_EDIT_BATCH_CONTRACT_HASH,
    capturePolicyHash: digest(value.capturePolicyHash),
    sessionId: identifier(value.sessionId),
    runId: identifier(value.runId),
    decisionHash: digest(value.decisionHash),
    receiptHash: digest(value.receiptHash),
    createdRootNodeIdsHash: digest(value.createdRootNodeIdsHash),
    sequence: safeCount(
      value.sequence,
      POST_INSERT_EDIT_CAPTURE_LIMITS.maxBatches - 1,
    ),
    transactionCount,
    sourceCounts,
    nodeCounts,
    categoryCounts,
    privacyProjectionBeforeHash: digest(value.privacyProjectionBeforeHash),
    privacyProjectionAfterHash: digest(value.privacyProjectionAfterHash),
    startedElapsedMs,
    endedElapsedMs,
    truncated: value.truncated,
    droppedTransactionCount: safeCount(
      value.droppedTransactionCount,
      POST_INSERT_EDIT_CAPTURE_LIMITS.maxTransactions,
    ),
    stopReason: value.stopReason as PostInsertEditStopReasonV1 | null,
  };
}

export function hashPostInsertEditBatch(input: unknown): string {
  try {
    const value = record(
      cloneCanonicalJson(input, {
        label: 'post-insert edit batch',
        maxBytes: POST_INSERT_EDIT_CAPTURE_LIMITS.maxBatchBytes,
      }),
    );
    exact(value, BATCH_FIELDS);
    const body = parseBody(value);
    return hashCanonicalJsonValue({ domain: BATCH_DOMAIN, value: body });
  } catch (cause) {
    throw remintContractError(cause);
  }
}

export function parsePostInsertEditBatch(
  input: unknown,
): PostInsertEditBatchV1 {
  try {
    const cloned = cloneCanonicalJson(input, {
      label: 'post-insert edit batch',
      maxBytes: POST_INSERT_EDIT_CAPTURE_LIMITS.maxBatchBytes,
    });
    const value = record(cloned);
    exact(value, BATCH_FIELDS);
    canonicalJsonByteLength(
      value,
      POST_INSERT_EDIT_CAPTURE_LIMITS.maxBatchBytes,
      'post-insert edit batch',
    );
    const claimedHash = digest(value.batchHash);
    const body = parseBody(value);
    const actualHash = hashCanonicalJsonValue({
      domain: BATCH_DOMAIN,
      value: body,
    });
    if (claimedHash !== actualHash) {
      failContract('Post-insert edit batch hash mismatch');
    }
    return deepFreeze({ ...body, batchHash: actualHash });
  } catch (cause) {
    throw remintContractError(cause);
  }
}
