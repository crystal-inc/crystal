import {
  cloneCanonicalJson,
  hashCanonicalJsonValue,
  type CanonicalJsonValue,
} from '@repo/shared';
import {
  parseCandidateCommitReceipt,
  type CandidateCommitReceiptV1,
} from './candidateCommitContracts';

const SHA_256_PATTERN = /^sha256:[0-9a-f]{64}$/;
const MAX_ID_LENGTH = 512;
const MAX_LEDGER_INPUT_BYTES = 1024 * 1024;
const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;
const MAX_OUTBOX_OBLIGATIONS = 64;

export const DESIGN_AGENT_ARTIFACT_KINDS_V1 = Object.freeze([
  'design-agent-inverse',
  'design-agent-outbox-payload',
] as const);
export type DesignAgentArtifactKindV1 =
  (typeof DESIGN_AGENT_ARTIFACT_KINDS_V1)[number];

export const DESIGN_AGENT_OUTBOX_KINDS_V1 = Object.freeze([
  'NOTIFICATION',
] as const);
export type DesignAgentOutboxKindV1 =
  (typeof DESIGN_AGENT_OUTBOX_KINDS_V1)[number];

export const DESIGN_AGENT_DISABLED_OBLIGATION_KINDS_V1 = Object.freeze([
  'LONG_TERM_MEMORY',
  'DESIGN_TO_CODE_BRIDGE',
  'CODE_TO_DESIGN_BRIDGE',
] as const);
export type DesignAgentDisabledObligationKindV1 =
  (typeof DESIGN_AGENT_DISABLED_OBLIGATION_KINDS_V1)[number];

export interface DesignAgentArtifactRefV1 {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly ownerId: string;
  readonly runId: string;
  readonly artifactId: string;
  readonly kind: DesignAgentArtifactKindV1;
  readonly sha256: string;
  readonly byteLength: number;
  readonly expiresAt: string;
}

export interface DesignAgentActorRefV1 {
  readonly actorId: string;
  readonly principalId: string;
  readonly workspaceId: string;
}

export interface CanonicalAuditReceiptV1 {
  readonly schemaVersion: 1;
  readonly auditId: string;
  readonly eventKind: 'CANONICAL_COMMIT_PERSISTED';
  readonly transactionId: string;
  readonly runId: string;
  readonly actorId: string;
  readonly eventHash: string;
}

export interface OutboxObligationV1 {
  readonly schemaVersion: 1;
  readonly outboxId: string;
  readonly effectKey: string;
  readonly kind: DesignAgentOutboxKindV1;
  readonly payloadRef: DesignAgentArtifactRefV1;
  readonly payloadHash: string;
}

export interface DisabledObligationV1 {
  readonly schemaVersion: 1;
  readonly kind: DesignAgentDisabledObligationKindV1;
  readonly disposition: 'DISABLED_BY_PROFILE';
  readonly profileId: 'GREENFIELD_NO_CONTEXT';
}

export interface DesignAgentCommitAuthorizationV1 {
  readonly schemaVersion: 1;
  readonly transactionId: string;
  readonly idempotencyKey: string;
  readonly runId: string;
  readonly intentRevision: number;
  readonly cancelEpoch: number;
  readonly baseRevision: string;
  readonly patchHash: string;
  readonly inverseArtifactRef: DesignAgentArtifactRefV1;
  readonly approvalHash: string;
  readonly permitHash: string;
  readonly actor: DesignAgentActorRefV1;
  readonly audit: CanonicalAuditReceiptV1;
  readonly enabledOutbox: readonly OutboxObligationV1[];
  readonly disabledObligations: readonly DisabledObligationV1[];
}

export interface DesignAgentCommitBundleV1 {
  readonly schemaVersion: 1;
  readonly transactionId: string;
  readonly idempotencyKey: string;
  readonly runId: string;
  readonly intentRevision: number;
  readonly cancelEpoch: number;
  readonly baseRevision: string;
  readonly committedRevision: string;
  readonly patchHash: string;
  readonly inverseArtifactRef: DesignAgentArtifactRefV1;
  readonly approvalHash: string;
  readonly permitHash: string;
  readonly actor: DesignAgentActorRefV1;
  readonly audit: CanonicalAuditReceiptV1;
  readonly enabledOutbox: readonly OutboxObligationV1[];
  readonly disabledObligations: readonly DisabledObligationV1[];
  readonly persistedAt: string;
}

export interface DesignAgentCommitReceiptV1 extends DesignAgentCommitBundleV1 {
  readonly state: 'PERSISTED';
  readonly candidateCommitReceipt: CandidateCommitReceiptV1;
  readonly receiptHash: string;
}

export class DesignAgentCommitContractError extends Error {
  readonly code = 'INVALID_DESIGN_AGENT_COMMIT_CONTRACT' as const;

  constructor(message: string) {
    super(message);
    this.name = 'DesignAgentCommitContractError';
  }
}

type UnknownRecord = Record<string, unknown>;

function fail(message: string): never {
  throw new DesignAgentCommitContractError(message);
}

function cloneInput(input: unknown, label: string): unknown {
  try {
    return cloneCanonicalJson(input, {
      label,
      maxBytes: MAX_LEDGER_INPUT_BYTES,
    });
  } catch (cause) {
    fail(cause instanceof Error ? cause.message : `${label} is invalid`);
  }
}

function record(input: unknown, label: string): UnknownRecord {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    fail(`${label} must be an object`);
  }
  return input as UnknownRecord;
}

function exact(
  input: UnknownRecord,
  keys: readonly string[],
  label: string,
): void {
  const actual = Object.keys(input).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    fail(`${label} has an invalid field set`);
  }
}

function boundedString(input: unknown, label: string): string {
  if (
    typeof input !== 'string' ||
    input.length === 0 ||
    input.length > MAX_ID_LENGTH
  ) {
    fail(`${label} must be a non-empty bounded string`);
  }
  return input;
}

function digest(input: unknown, label: string): string {
  if (typeof input !== 'string' || !SHA_256_PATTERN.test(input)) {
    fail(`${label} must be a lowercase sha256 digest`);
  }
  return input;
}

function version(input: unknown, label: string): number {
  if (!Number.isSafeInteger(input) || (input as number) < 0) {
    fail(`${label} must be a nonnegative safe integer`);
  }
  return input as number;
}

function timestamp(input: unknown, label: string): string {
  const value = boundedString(input, label);
  if (!Number.isFinite(Date.parse(value))) fail(`${label} must be a timestamp`);
  return value;
}

function parseActor(input: unknown): DesignAgentActorRefV1 {
  const value = record(input, 'actor');
  exact(value, ['actorId', 'principalId', 'workspaceId'], 'actor');
  return Object.freeze({
    actorId: boundedString(value.actorId, 'actor.actorId'),
    principalId: boundedString(value.principalId, 'actor.principalId'),
    workspaceId: boundedString(value.workspaceId, 'actor.workspaceId'),
  });
}

function parseArtifact(
  input: unknown,
  expectedKind: DesignAgentArtifactKindV1 | null,
  label: string,
): DesignAgentArtifactRefV1 {
  const value = record(input, label);
  exact(
    value,
    [
      'tenantId',
      'workspaceId',
      'ownerId',
      'runId',
      'artifactId',
      'kind',
      'sha256',
      'byteLength',
      'expiresAt',
    ],
    label,
  );
  if (
    typeof value.kind !== 'string' ||
    !DESIGN_AGENT_ARTIFACT_KINDS_V1.includes(
      value.kind as DesignAgentArtifactKindV1,
    ) ||
    (expectedKind !== null && value.kind !== expectedKind)
  ) {
    fail(`${label}.kind is unsupported`);
  }
  if (
    !Number.isSafeInteger(value.byteLength) ||
    (value.byteLength as number) < 0 ||
    (value.byteLength as number) > MAX_ARTIFACT_BYTES
  ) {
    fail(`${label}.byteLength exceeds its bound`);
  }
  return Object.freeze({
    tenantId: boundedString(value.tenantId, `${label}.tenantId`),
    workspaceId: boundedString(value.workspaceId, `${label}.workspaceId`),
    ownerId: boundedString(value.ownerId, `${label}.ownerId`),
    runId: boundedString(value.runId, `${label}.runId`),
    artifactId: boundedString(value.artifactId, `${label}.artifactId`),
    kind: value.kind as DesignAgentArtifactKindV1,
    sha256: digest(value.sha256, `${label}.sha256`),
    byteLength: value.byteLength as number,
    expiresAt: timestamp(value.expiresAt, `${label}.expiresAt`),
  });
}

function parseAudit(input: unknown): CanonicalAuditReceiptV1 {
  const value = record(input, 'audit');
  exact(
    value,
    [
      'schemaVersion',
      'auditId',
      'eventKind',
      'transactionId',
      'runId',
      'actorId',
      'eventHash',
    ],
    'audit',
  );
  if (
    value.schemaVersion !== 1 ||
    value.eventKind !== 'CANONICAL_COMMIT_PERSISTED'
  ) {
    fail('audit schema or event kind is unsupported');
  }
  const preimage = {
    schemaVersion: 1 as const,
    auditId: boundedString(value.auditId, 'audit.auditId'),
    eventKind: 'CANONICAL_COMMIT_PERSISTED' as const,
    transactionId: boundedString(value.transactionId, 'audit.transactionId'),
    runId: boundedString(value.runId, 'audit.runId'),
    actorId: boundedString(value.actorId, 'audit.actorId'),
  };
  const eventHash = digest(value.eventHash, 'audit.eventHash');
  if (eventHash !== hashCanonicalJsonValue(preimage)) {
    fail('audit.eventHash does not bind the audit receipt');
  }
  return Object.freeze({ ...preimage, eventHash });
}

function sameOwnerScope(
  left: DesignAgentArtifactRefV1,
  right: DesignAgentArtifactRefV1,
): boolean {
  return (
    left.tenantId === right.tenantId &&
    left.workspaceId === right.workspaceId &&
    left.ownerId === right.ownerId &&
    left.runId === right.runId
  );
}

function parseEnabledOutbox(
  input: unknown,
  owner: DesignAgentArtifactRefV1,
): readonly OutboxObligationV1[] {
  if (!Array.isArray(input) || input.length > MAX_OUTBOX_OBLIGATIONS) {
    fail('enabledOutbox must be a bounded array');
  }
  const ids = new Set<string>();
  const effectKeys = new Set<string>();
  return Object.freeze(
    input.map((entry, index) => {
      const label = `enabledOutbox[${index}]`;
      const value = record(entry, label);
      exact(
        value,
        [
          'schemaVersion',
          'outboxId',
          'effectKey',
          'kind',
          'payloadRef',
          'payloadHash',
        ],
        label,
      );
      if (value.schemaVersion !== 1 || value.kind !== 'NOTIFICATION') {
        fail(`${label} schema or outbox kind is unsupported`);
      }
      const outboxId = boundedString(value.outboxId, `${label}.outboxId`);
      const effectKey = boundedString(value.effectKey, `${label}.effectKey`);
      if (ids.has(outboxId) || effectKeys.has(effectKey)) {
        fail('enabledOutbox contains a duplicate identity');
      }
      ids.add(outboxId);
      effectKeys.add(effectKey);
      const payloadRef = parseArtifact(
        value.payloadRef,
        'design-agent-outbox-payload',
        `${label}.payloadRef`,
      );
      const payloadHash = digest(value.payloadHash, `${label}.payloadHash`);
      if (
        payloadHash !== payloadRef.sha256 ||
        !sameOwnerScope(owner, payloadRef)
      ) {
        fail(`${label} payload is not a matching owner-scoped artifact`);
      }
      return Object.freeze({
        schemaVersion: 1 as const,
        outboxId,
        effectKey,
        kind: 'NOTIFICATION' as const,
        payloadRef,
        payloadHash,
      });
    }),
  );
}

function parseDisabledObligations(
  input: unknown,
): readonly DisabledObligationV1[] {
  if (
    !Array.isArray(input) ||
    input.length !== DESIGN_AGENT_DISABLED_OBLIGATION_KINDS_V1.length
  ) {
    fail('disabledObligations must settle the exact profile-disabled set');
  }
  const seen = new Set<string>();
  const parsed = input.map((entry, index) => {
    const label = `disabledObligations[${index}]`;
    const value = record(entry, label);
    exact(value, ['schemaVersion', 'kind', 'disposition', 'profileId'], label);
    if (
      value.schemaVersion !== 1 ||
      value.disposition !== 'DISABLED_BY_PROFILE' ||
      value.profileId !== 'GREENFIELD_NO_CONTEXT' ||
      typeof value.kind !== 'string' ||
      !DESIGN_AGENT_DISABLED_OBLIGATION_KINDS_V1.includes(
        value.kind as DesignAgentDisabledObligationKindV1,
      ) ||
      seen.has(value.kind)
    ) {
      fail(`${label} is not an exact disabled-profile settlement`);
    }
    seen.add(value.kind);
    return Object.freeze({
      schemaVersion: 1 as const,
      kind: value.kind as DesignAgentDisabledObligationKindV1,
      disposition: 'DISABLED_BY_PROFILE' as const,
      profileId: 'GREENFIELD_NO_CONTEXT' as const,
    });
  });
  return Object.freeze(parsed);
}

const AUTHORIZATION_KEYS = Object.freeze([
  'schemaVersion',
  'transactionId',
  'idempotencyKey',
  'runId',
  'intentRevision',
  'cancelEpoch',
  'baseRevision',
  'patchHash',
  'inverseArtifactRef',
  'approvalHash',
  'permitHash',
  'actor',
  'audit',
  'enabledOutbox',
  'disabledObligations',
] as const);

export function parseDesignAgentCommitAuthorization(
  input: unknown,
): DesignAgentCommitAuthorizationV1 {
  const value = record(
    cloneInput(input, 'design agent authorization'),
    'authorization',
  );
  exact(value, AUTHORIZATION_KEYS, 'authorization');
  if (value.schemaVersion !== 1) fail('authorization schema is unsupported');
  const inverseArtifactRef = parseArtifact(
    value.inverseArtifactRef,
    'design-agent-inverse',
    'inverseArtifactRef',
  );
  const actor = parseActor(value.actor);
  const audit = parseAudit(value.audit);
  const authorization = Object.freeze({
    schemaVersion: 1 as const,
    transactionId: boundedString(value.transactionId, 'transactionId'),
    idempotencyKey: boundedString(value.idempotencyKey, 'idempotencyKey'),
    runId: boundedString(value.runId, 'runId'),
    intentRevision: version(value.intentRevision, 'intentRevision'),
    cancelEpoch: version(value.cancelEpoch, 'cancelEpoch'),
    baseRevision: digest(value.baseRevision, 'baseRevision'),
    patchHash: digest(value.patchHash, 'patchHash'),
    inverseArtifactRef,
    approvalHash: digest(value.approvalHash, 'approvalHash'),
    permitHash: digest(value.permitHash, 'permitHash'),
    actor,
    audit,
    enabledOutbox: parseEnabledOutbox(value.enabledOutbox, inverseArtifactRef),
    disabledObligations: parseDisabledObligations(value.disabledObligations),
  });
  if (
    authorization.runId !== inverseArtifactRef.runId ||
    authorization.actor.workspaceId !== inverseArtifactRef.workspaceId ||
    authorization.audit.transactionId !== authorization.transactionId ||
    authorization.audit.runId !== authorization.runId ||
    authorization.audit.actorId !== authorization.actor.actorId
  ) {
    fail('authorization identities do not share one authority scope');
  }
  return authorization;
}

function receiptPreimage(
  receipt: Omit<DesignAgentCommitReceiptV1, 'receiptHash'>,
): CanonicalJsonValue {
  return receipt as unknown as CanonicalJsonValue;
}

export function hashDesignAgentCommitReceipt(
  input: Omit<DesignAgentCommitReceiptV1, 'receiptHash'>,
): string {
  return hashCanonicalJsonValue(receiptPreimage(input));
}

export function parseDesignAgentCommitReceipt(
  input: unknown,
): DesignAgentCommitReceiptV1 {
  const value = record(cloneInput(input, 'design agent receipt'), 'receipt');
  exact(
    value,
    [
      ...AUTHORIZATION_KEYS.filter((key) => key !== 'schemaVersion'),
      'schemaVersion',
      'committedRevision',
      'persistedAt',
      'state',
      'candidateCommitReceipt',
      'receiptHash',
    ],
    'receipt',
  );
  const authorization = parseDesignAgentCommitAuthorization(
    Object.fromEntries(AUTHORIZATION_KEYS.map((key) => [key, value[key]])),
  );
  if (value.state !== 'PERSISTED') fail('receipt state is unsupported');
  const candidateCommitReceipt = parseCandidateCommitReceipt(
    value.candidateCommitReceipt,
  );
  const committedRevision = digest(
    value.committedRevision,
    'committedRevision',
  );
  if (
    candidateCommitReceipt.commitIdempotencyKey !==
      authorization.idempotencyKey ||
    candidateCommitReceipt.operationHash !== authorization.patchHash ||
    candidateCommitReceipt.previousSnapshotHash !==
      authorization.baseRevision ||
    candidateCommitReceipt.committedSnapshotHash !== committedRevision
  ) {
    fail(
      'candidate receipt does not bind the authorized base, patch, identity, and committed revision',
    );
  }
  const preimage = Object.freeze({
    ...authorization,
    committedRevision,
    persistedAt: timestamp(value.persistedAt, 'persistedAt'),
    state: 'PERSISTED' as const,
    candidateCommitReceipt,
  });
  const receiptHash = digest(value.receiptHash, 'receiptHash');
  if (receiptHash !== hashDesignAgentCommitReceipt(preimage)) {
    fail('receiptHash does not bind the complete receipt');
  }
  return Object.freeze({ ...preimage, receiptHash });
}

export function createDesignAgentCommitReceipt(input: {
  readonly authorization: DesignAgentCommitAuthorizationV1;
  readonly committedRevision: string;
  readonly persistedAt: string;
  readonly candidateCommitReceipt: CandidateCommitReceiptV1;
}): DesignAgentCommitReceiptV1 {
  const preimage = Object.freeze({
    ...input.authorization,
    committedRevision: digest(input.committedRevision, 'committedRevision'),
    persistedAt: timestamp(input.persistedAt, 'persistedAt'),
    state: 'PERSISTED' as const,
    candidateCommitReceipt: parseCandidateCommitReceipt(
      input.candidateCommitReceipt,
    ),
  });
  return parseDesignAgentCommitReceipt({
    ...preimage,
    receiptHash: hashDesignAgentCommitReceipt(preimage),
  });
}
