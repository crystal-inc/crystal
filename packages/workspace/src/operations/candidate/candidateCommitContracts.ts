import { cloneCanonicalJson, hashCanonicalJsonValue } from "@repo/shared";

const MAX_COMMIT_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_CONTAINER_ENTRIES = 2_048;
const MAX_DEPENDENCIES = 2_048;
const MAX_RECEIPT_ROOTS = 64;
const MAX_STRING_LENGTH = 16_384;
const SHA_256_PATTERN = /^sha256:[0-9a-f]{64}$/;
const RESERVED_ID_NAMES = new Set(["__proto__", "constructor", "prototype"]);

const CAPABILITY_DOMAIN = "frontier-candidate-commit-capability-v1";
const DEPENDENCY_DOMAIN = "frontier-candidate-commit-dependency-v1";
const DEPENDENCY_READ_SET_DOMAIN =
  "frontier-candidate-commit-dependency-read-set-v1";
const DEPENDENCY_STATE_DOMAIN =
  "frontier-candidate-commit-dependency-state-v1";
const RECEIPT_DOMAIN = "frontier-candidate-commit-receipt-v1";

export const FRONTIER_ARTIFACT_KINDS_V1 = Object.freeze([
  "frontier-task",
  "frontier-context",
  "frontier-plan",
  "frontier-candidate",
  "portfolio-comparison",
  "portfolio-decision",
  "candidate-commit-capability",
  "candidate-commit-receipt",
  "candidate-source",
  "candidate-source-repair",
  "layout-skeleton",
  "candidate-operations",
  "candidate-placement-binding",
  "candidate-steering",
  "copy-risk-policy",
  "copy-risk-rights-manifest",
  "copy-risk-source-evidence",
  "copy-risk-source-result",
  "copy-risk-family-result",
  "copy-risk-review-assignment",
  "copy-risk-review-attestation",
  "copy-risk-evidence",
  "copy-risk-decision",
  "professional-readiness-decision",
  "native-snapshot",
  "native-resources",
  "source-map",
  "decision-manifest",
  "dependency-read-set",
  "canonical-render",
  "contextual-render",
  "diversity-embedding",
  "native-candidate-patch",
] as const);

export type FrontierArtifactKindV1 =
  (typeof FRONTIER_ARTIFACT_KINDS_V1)[number];

export interface OwnerScopedArtifactRefV1<
  K extends FrontierArtifactKindV1 = FrontierArtifactKindV1,
> {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly ownerId: string;
  readonly runId: string;
  readonly artifactId: string;
  readonly kind: K;
  readonly sha256: string;
  readonly byteLength: number;
  readonly expiresAt: string;
}

export interface CandidateCommitCapabilityV1 {
  readonly schemaVersion: 1;
  readonly capabilityId: string;
  readonly runId: string;
  readonly contextRef: OwnerScopedArtifactRefV1<"frontier-context">;
  readonly portfolioContextEpoch: number;
  readonly finalGenerationPathManifestHash: string;
  readonly decisionRef: OwnerScopedArtifactRefV1<"portfolio-decision">;
  readonly decisionHash: string;
  readonly operationHash: string;
  readonly placementOperationHash: string;
  readonly placementBindingHash: string;
  readonly expectedRelevantTargetHash: string;
  readonly dependencyReadSetHash: string;
  readonly expectedDependencyStateHash: string;
  readonly expectedPlacementStateHash: string;
  readonly expiresAt: string;
  readonly singleUseNonceHash: string;
}

export const CANDIDATE_COMMIT_DEPENDENCY_KINDS = Object.freeze([
  "resource",
  "governed-source",
  "rights-manifest",
  "copy-risk-evidence",
] as const);

export type CandidateCommitDependencyKind =
  (typeof CANDIDATE_COMMIT_DEPENDENCY_KINDS)[number];

const DEPENDENCY_ARTIFACT_KIND = Object.freeze({
  resource: "native-resources",
  "governed-source": "candidate-source",
  "rights-manifest": "copy-risk-rights-manifest",
  "copy-risk-evidence": "copy-risk-evidence",
} satisfies Record<CandidateCommitDependencyKind, FrontierArtifactKindV1>);

export interface CandidateCommitDependencyReadV1 {
  readonly kind: CandidateCommitDependencyKind;
  readonly ref: OwnerScopedArtifactRefV1;
}

export interface CandidateCommitDependencyReadSetV1 {
  readonly schemaVersion: 1;
  readonly entries: readonly CandidateCommitDependencyReadV1[];
}

export type CandidateCommitDependencyAuthorizationState =
  | "authorized"
  | "revoked"
  | "tombstoned";

export interface CandidateCommitDependencyStateEntryV1 {
  readonly dependencyHash: string;
  readonly authorizationEpoch: number;
  readonly tombstoneEpoch: number;
  readonly state: CandidateCommitDependencyAuthorizationState;
}

export interface CandidateCommitDependencyStateV1 {
  readonly schemaVersion: 1;
  readonly entries: readonly CandidateCommitDependencyStateEntryV1[];
}

export interface CandidateCommitReceiptEvidenceV1 {
  readonly copyRiskDecisionHash: string;
  readonly disciplinePolicyHash: string;
}

export interface CandidateCommitReceiptV1 {
  readonly commitId: string;
  readonly commitIdempotencyKey: string;
  readonly capabilityHash: string;
  readonly decisionHash: string;
  readonly operationHash: string;
  readonly placementOperationHash: string;
  readonly copyRiskDecisionHash: string;
  readonly disciplinePolicyHash: string;
  readonly previousSnapshotHash: string;
  readonly committedSnapshotHash: string;
  readonly createdRootNodeIds: readonly string[];
  readonly touchedParentNodeIds: readonly string[];
  readonly undoGroupId: string;
}

export class CandidateCommitContractError extends Error {
  readonly code = "invalid-commit-contract" as const;
  readonly operationIndex = null;

  constructor(message: string) {
    super(message);
    this.name = "CandidateCommitContractError";
  }
}

type UnknownRecord = Record<string, unknown>;

function contractError(cause: unknown): CandidateCommitContractError {
  try {
    if (cause instanceof CandidateCommitContractError) return cause;
    return new CandidateCommitContractError(
      cause instanceof Error ? cause.message : String(cause),
    );
  } catch {
    return new CandidateCommitContractError(
      "Candidate commit contract validation failed",
    );
  }
}

function cloneInput(input: unknown, label: string): unknown {
  return cloneCanonicalJson(input, {
    label,
    maxBytes: MAX_COMMIT_INPUT_BYTES,
    beforeArrayAllocation: ({ path, length }) => {
      if (length > MAX_CONTAINER_ENTRIES) {
        throw new Error(`${path} is too large`);
      }
    },
    beforeObjectAllocation: ({ path, keyCount }) => {
      if (keyCount > MAX_CONTAINER_ENTRIES) {
        throw new Error(`${path} has too many fields`);
      }
    },
  });
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

function record(input: unknown, label: string): UnknownRecord {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new Error(`${label} must be an object`);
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
    throw new Error(
      `${label} must have exactly the keys ${expected.join(", ")}`,
    );
  }
}

function stringValue(input: unknown, label: string): string {
  if (typeof input !== "string" || input.length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  if (input.length > MAX_STRING_LENGTH) {
    throw new Error(`${label} is too long`);
  }
  return input;
}

function identifier(input: unknown, label: string): string {
  const value = stringValue(input, label);
  if (RESERVED_ID_NAMES.has(value)) {
    throw new Error(`${label} must not be the reserved name "${value}"`);
  }
  return value;
}

function digest(input: unknown, label: string): string {
  if (typeof input !== "string" || !SHA_256_PATTERN.test(input)) {
    throw new Error(`${label} must be a lowercase sha256 digest`);
  }
  return input;
}

function safeInteger(input: unknown, label: string): number {
  if (
    typeof input !== "number" ||
    !Number.isSafeInteger(input) ||
    input < 0
  ) {
    throw new Error(`${label} must be a non-negative safe integer`);
  }
  return input;
}

function timestamp(input: unknown, label: string): string {
  const value = stringValue(input, label);
  let normalized: string;
  try {
    normalized = new Date(value).toISOString();
  } catch {
    throw new Error(`${label} must be a canonical ISO timestamp`);
  }
  if (normalized !== value) {
    throw new Error(`${label} must be a canonical ISO timestamp`);
  }
  return value;
}

function enumeration<T extends string>(
  input: unknown,
  values: readonly T[],
  label: string,
): T {
  if (typeof input !== "string" || !values.includes(input as T)) {
    throw new Error(`${label} is invalid`);
  }
  return input as T;
}

function parseArtifactRefValue<K extends FrontierArtifactKindV1>(
  input: unknown,
  label: string,
  requiredKind?: K,
): OwnerScopedArtifactRefV1<K> {
  const value = record(input, label);
  exact(
    value,
    [
      "tenantId",
      "workspaceId",
      "ownerId",
      "runId",
      "artifactId",
      "kind",
      "sha256",
      "byteLength",
      "expiresAt",
    ],
    label,
  );
  const kind = enumeration(value.kind, FRONTIER_ARTIFACT_KINDS_V1, `${label}.kind`);
  if (requiredKind !== undefined && kind !== requiredKind) {
    throw new Error(`${label}.kind must be ${requiredKind}`);
  }
  return deepFreeze({
    tenantId: identifier(value.tenantId, `${label}.tenantId`),
    workspaceId: identifier(value.workspaceId, `${label}.workspaceId`),
    ownerId: identifier(value.ownerId, `${label}.ownerId`),
    runId: identifier(value.runId, `${label}.runId`),
    artifactId: identifier(value.artifactId, `${label}.artifactId`),
    kind: kind as K,
    sha256: digest(value.sha256, `${label}.sha256`),
    byteLength: safeInteger(value.byteLength, `${label}.byteLength`),
    expiresAt: timestamp(value.expiresAt, `${label}.expiresAt`),
  });
}

function sameOwnerScope(
  left: OwnerScopedArtifactRefV1,
  right: OwnerScopedArtifactRefV1,
): boolean {
  return (
    left.tenantId === right.tenantId &&
    left.workspaceId === right.workspaceId &&
    left.ownerId === right.ownerId &&
    left.runId === right.runId
  );
}

function parseCapabilityValue(input: unknown): CandidateCommitCapabilityV1 {
  const value = record(input, "capability");
  exact(
    value,
    [
      "schemaVersion",
      "capabilityId",
      "runId",
      "contextRef",
      "portfolioContextEpoch",
      "finalGenerationPathManifestHash",
      "decisionRef",
      "decisionHash",
      "operationHash",
      "placementOperationHash",
      "placementBindingHash",
      "expectedRelevantTargetHash",
      "dependencyReadSetHash",
      "expectedDependencyStateHash",
      "expectedPlacementStateHash",
      "expiresAt",
      "singleUseNonceHash",
    ],
    "capability",
  );
  if (value.schemaVersion !== 1) {
    throw new Error("capability.schemaVersion must be 1");
  }
  const runId = identifier(value.runId, "capability.runId");
  const contextRef = parseArtifactRefValue(
    value.contextRef,
    "capability.contextRef",
    "frontier-context",
  );
  const decisionRef = parseArtifactRefValue(
    value.decisionRef,
    "capability.decisionRef",
    "portfolio-decision",
  );
  if (contextRef.runId !== runId || decisionRef.runId !== runId) {
    throw new Error("capability refs must carry the capability runId");
  }
  if (!sameOwnerScope(contextRef, decisionRef)) {
    throw new Error("capability refs must share owner scope");
  }
  const expiresAt = timestamp(value.expiresAt, "capability.expiresAt");
  const decisionHash = digest(
    value.decisionHash,
    "capability.decisionHash",
  );
  if (decisionHash !== decisionRef.sha256) {
    throw new Error("capability.decisionHash must match decisionRef.sha256");
  }
  if (
    Date.parse(expiresAt) > Date.parse(contextRef.expiresAt) ||
    Date.parse(expiresAt) > Date.parse(decisionRef.expiresAt)
  ) {
    throw new Error("capability must not outlive its context or decision ref");
  }
  return deepFreeze({
    schemaVersion: 1,
    capabilityId: identifier(value.capabilityId, "capability.capabilityId"),
    runId,
    contextRef,
    portfolioContextEpoch: safeInteger(
      value.portfolioContextEpoch,
      "capability.portfolioContextEpoch",
    ),
    finalGenerationPathManifestHash: digest(
      value.finalGenerationPathManifestHash,
      "capability.finalGenerationPathManifestHash",
    ),
    decisionRef,
    decisionHash,
    operationHash: digest(value.operationHash, "capability.operationHash"),
    placementOperationHash: digest(
      value.placementOperationHash,
      "capability.placementOperationHash",
    ),
    placementBindingHash: digest(
      value.placementBindingHash,
      "capability.placementBindingHash",
    ),
    expectedRelevantTargetHash: digest(
      value.expectedRelevantTargetHash,
      "capability.expectedRelevantTargetHash",
    ),
    dependencyReadSetHash: digest(
      value.dependencyReadSetHash,
      "capability.dependencyReadSetHash",
    ),
    expectedDependencyStateHash: digest(
      value.expectedDependencyStateHash,
      "capability.expectedDependencyStateHash",
    ),
    expectedPlacementStateHash: digest(
      value.expectedPlacementStateHash,
      "capability.expectedPlacementStateHash",
    ),
    expiresAt,
    singleUseNonceHash: digest(
      value.singleUseNonceHash,
      "capability.singleUseNonceHash",
    ),
  });
}

export function parseCandidateCommitCapability(
  input: unknown,
): CandidateCommitCapabilityV1 {
  try {
    return parseCapabilityValue(cloneInput(input, "capability"));
  } catch (cause) {
    throw contractError(cause);
  }
}

export function hashCandidateCommitCapability(input: unknown): string {
  const capability = parseCandidateCommitCapability(input);
  return hashCanonicalJsonValue({ domain: CAPABILITY_DOMAIN, value: capability });
}

function parseDependencyReadValue(
  input: unknown,
  label: string,
): CandidateCommitDependencyReadV1 {
  const value = record(input, label);
  exact(value, ["kind", "ref"], label);
  const kind = enumeration(
    value.kind,
    CANDIDATE_COMMIT_DEPENDENCY_KINDS,
    `${label}.kind`,
  );
  const ref = parseArtifactRefValue(value.ref, `${label}.ref`);
  if (ref.kind !== DEPENDENCY_ARTIFACT_KIND[kind]) {
    throw new Error(
      `${label}.ref.kind must be ${DEPENDENCY_ARTIFACT_KIND[kind]} for ${kind}`,
    );
  }
  return deepFreeze({ kind, ref });
}

function dependencyHashParsed(input: CandidateCommitDependencyReadV1): string {
  return hashCanonicalJsonValue({ domain: DEPENDENCY_DOMAIN, value: input });
}

export function dependencyHashForCandidateCommit(input: unknown): string {
  try {
    const parsed = parseDependencyReadValue(
      cloneInput(input, "dependency"),
      "dependency",
    );
    return dependencyHashParsed(parsed);
  } catch (cause) {
    throw contractError(cause);
  }
}

function parseDependencyReadSetValue(
  input: unknown,
): CandidateCommitDependencyReadSetV1 {
  const value = record(input, "dependency read set");
  exact(value, ["schemaVersion", "entries"], "dependency read set");
  if (value.schemaVersion !== 1) {
    throw new Error("dependency read set.schemaVersion must be 1");
  }
  if (!Array.isArray(value.entries)) {
    throw new Error("dependency read set.entries must be an array");
  }
  if (value.entries.length > MAX_DEPENDENCIES) {
    throw new Error("dependency read set.entries is too large");
  }
  const entries = value.entries.map((entry, index) =>
    parseDependencyReadValue(entry, `dependency read set.entries[${index}]`),
  );
  const first = entries[0];
  if (
    first &&
    entries.some((entry) => !sameOwnerScope(first.ref, entry.ref))
  ) {
    throw new Error("dependency read set entries must share owner scope");
  }
  let previousHash: string | null = null;
  for (const entry of entries) {
    const hash = dependencyHashParsed(entry);
    if (previousHash !== null && hash <= previousHash) {
      throw new Error(
        "dependency read set.entries must be uniquely sorted by dependency hash",
      );
    }
    previousHash = hash;
  }
  return deepFreeze({ schemaVersion: 1, entries });
}

export function parseCandidateCommitDependencyReadSet(
  input: unknown,
): CandidateCommitDependencyReadSetV1 {
  try {
    return parseDependencyReadSetValue(cloneInput(input, "dependency read set"));
  } catch (cause) {
    throw contractError(cause);
  }
}

export function hashCandidateCommitDependencyReadSet(input: unknown): string {
  const readSet = parseCandidateCommitDependencyReadSet(input);
  return hashCanonicalJsonValue({
    domain: DEPENDENCY_READ_SET_DOMAIN,
    value: readSet,
  });
}

function parseDependencyStateEntry(
  input: unknown,
  label: string,
): CandidateCommitDependencyStateEntryV1 {
  const value = record(input, label);
  exact(
    value,
    ["dependencyHash", "authorizationEpoch", "tombstoneEpoch", "state"],
    label,
  );
  return deepFreeze({
    dependencyHash: digest(value.dependencyHash, `${label}.dependencyHash`),
    authorizationEpoch: safeInteger(
      value.authorizationEpoch,
      `${label}.authorizationEpoch`,
    ),
    tombstoneEpoch: safeInteger(
      value.tombstoneEpoch,
      `${label}.tombstoneEpoch`,
    ),
    state: enumeration(
      value.state,
      ["authorized", "revoked", "tombstoned"],
      `${label}.state`,
    ),
  });
}

function parseDependencyStateValue(
  input: unknown,
  expectedHashes?: readonly string[],
): CandidateCommitDependencyStateV1 {
  const value = record(input, "dependency state");
  exact(value, ["schemaVersion", "entries"], "dependency state");
  if (value.schemaVersion !== 1) {
    throw new Error("dependency state.schemaVersion must be 1");
  }
  if (!Array.isArray(value.entries)) {
    throw new Error("dependency state.entries must be an array");
  }
  if (value.entries.length > MAX_DEPENDENCIES) {
    throw new Error("dependency state.entries is too large");
  }
  const entries = value.entries.map((entry, index) =>
    parseDependencyStateEntry(entry, `dependency state.entries[${index}]`),
  );
  if (expectedHashes && entries.length !== expectedHashes.length) {
    throw new Error("dependency state must cover the exact dependency read set");
  }
  let previousHash: string | null = null;
  entries.forEach((entry, index) => {
    if (previousHash !== null && entry.dependencyHash <= previousHash) {
      throw new Error(
        "dependency state.entries must be uniquely sorted by dependency hash",
      );
    }
    if (expectedHashes && entry.dependencyHash !== expectedHashes[index]) {
      throw new Error("dependency state must match the exact dependency read set order");
    }
    previousHash = entry.dependencyHash;
  });
  return deepFreeze({ schemaVersion: 1, entries });
}

export function parseCandidateCommitDependencyState(
  input: unknown,
  readSetInput: unknown,
): CandidateCommitDependencyStateV1 {
  try {
    const readSet = parseCandidateCommitDependencyReadSet(readSetInput);
    const expectedHashes = readSet.entries.map(dependencyHashParsed);
    return parseDependencyStateValue(
      cloneInput(input, "dependency state"),
      expectedHashes,
    );
  } catch (cause) {
    throw contractError(cause);
  }
}

export function hashCandidateCommitDependencyState(
  input: unknown,
  readSetInput: unknown,
): string {
  try {
    const readSet = parseCandidateCommitDependencyReadSet(readSetInput);
    const expectedHashes = readSet.entries.map(dependencyHashParsed);
    const state = parseDependencyStateValue(
      cloneInput(input, "dependency state"),
      expectedHashes,
    );
    return hashCanonicalJsonValue({
      domain: DEPENDENCY_STATE_DOMAIN,
      value: state,
    });
  } catch (cause) {
    throw contractError(cause);
  }
}

function parseReceiptEvidenceValue(
  input: unknown,
): CandidateCommitReceiptEvidenceV1 {
  const value = record(input, "receipt evidence");
  exact(
    value,
    ["copyRiskDecisionHash", "disciplinePolicyHash"],
    "receipt evidence",
  );
  return deepFreeze({
    copyRiskDecisionHash: digest(
      value.copyRiskDecisionHash,
      "receipt evidence.copyRiskDecisionHash",
    ),
    disciplinePolicyHash: digest(
      value.disciplinePolicyHash,
      "receipt evidence.disciplinePolicyHash",
    ),
  });
}

export function parseCandidateCommitReceiptEvidence(
  input: unknown,
): CandidateCommitReceiptEvidenceV1 {
  try {
    return parseReceiptEvidenceValue(cloneInput(input, "receipt evidence"));
  } catch (cause) {
    throw contractError(cause);
  }
}

function uniqueIdentifiers(
  input: unknown,
  label: string,
  options: { readonly nonEmpty: boolean },
): readonly string[] {
  if (!Array.isArray(input)) throw new Error(`${label} must be an array`);
  if (options.nonEmpty && input.length === 0) {
    throw new Error(`${label} must not be empty`);
  }
  if (input.length > MAX_RECEIPT_ROOTS) {
    throw new Error(`${label} is too large`);
  }
  const seen = new Set<string>();
  const values = input.map((entry, index) => {
    const value = identifier(entry, `${label}[${index}]`);
    if (seen.has(value)) throw new Error(`${label} must contain unique ids`);
    seen.add(value);
    return value;
  });
  return deepFreeze(values);
}

function parseReceiptValue(input: unknown): CandidateCommitReceiptV1 {
  const value = record(input, "receipt");
  exact(
    value,
    [
      "commitId",
      "commitIdempotencyKey",
      "capabilityHash",
      "decisionHash",
      "operationHash",
      "placementOperationHash",
      "copyRiskDecisionHash",
      "disciplinePolicyHash",
      "previousSnapshotHash",
      "committedSnapshotHash",
      "createdRootNodeIds",
      "touchedParentNodeIds",
      "undoGroupId",
    ],
    "receipt",
  );
  return deepFreeze({
    commitId: identifier(value.commitId, "receipt.commitId"),
    commitIdempotencyKey: stringValue(
      value.commitIdempotencyKey,
      "receipt.commitIdempotencyKey",
    ),
    capabilityHash: digest(value.capabilityHash, "receipt.capabilityHash"),
    decisionHash: digest(value.decisionHash, "receipt.decisionHash"),
    operationHash: digest(value.operationHash, "receipt.operationHash"),
    placementOperationHash: digest(
      value.placementOperationHash,
      "receipt.placementOperationHash",
    ),
    copyRiskDecisionHash: digest(
      value.copyRiskDecisionHash,
      "receipt.copyRiskDecisionHash",
    ),
    disciplinePolicyHash: digest(
      value.disciplinePolicyHash,
      "receipt.disciplinePolicyHash",
    ),
    previousSnapshotHash: digest(
      value.previousSnapshotHash,
      "receipt.previousSnapshotHash",
    ),
    committedSnapshotHash: digest(
      value.committedSnapshotHash,
      "receipt.committedSnapshotHash",
    ),
    createdRootNodeIds: uniqueIdentifiers(
      value.createdRootNodeIds,
      "receipt.createdRootNodeIds",
      { nonEmpty: true },
    ),
    touchedParentNodeIds: uniqueIdentifiers(
      value.touchedParentNodeIds,
      "receipt.touchedParentNodeIds",
      { nonEmpty: false },
    ),
    undoGroupId: identifier(value.undoGroupId, "receipt.undoGroupId"),
  });
}

export function parseCandidateCommitReceipt(
  input: unknown,
): CandidateCommitReceiptV1 {
  try {
    return parseReceiptValue(cloneInput(input, "receipt"));
  } catch (cause) {
    throw contractError(cause);
  }
}

export function hashCandidateCommitReceipt(input: unknown): string {
  const receipt = parseCandidateCommitReceipt(input);
  return hashCanonicalJsonValue({ domain: RECEIPT_DOMAIN, value: receipt });
}
