import { cloneCanonicalJson, hashCanonicalJsonValue } from "@repo/shared";
import type { CandidateOperation } from "./candidateOperation";
import { parseCandidateOperations } from "./candidateOperation";

export const MAX_CANDIDATE_PLACEMENT_ROOTS = 64;
export const MAX_CANDIDATE_PLACEMENT_COORDINATE = 10_000_000;
export const MAX_CANDIDATE_PLACEMENT_GAP = 1_000_000;

const MAX_STRING_LENGTH = 16_384;
const MAX_CANDIDATE_PLACEMENT_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_CANDIDATE_PLACEMENT_CONTAINER_ENTRIES = 10_000;
const RESERVED_ID_NAMES = new Set(["__proto__", "constructor", "prototype"]);
const SHA_256_PATTERN = /^sha256:[0-9a-f]{64}$/;
const ARRAY_LIMITS = new Map<string, number>([
  ["binding.rootBindings", MAX_CANDIDATE_PLACEMENT_ROOTS],
  ["guard.rootBindings", MAX_CANDIDATE_PLACEMENT_ROOTS],
  ["operations artifact.operations", MAX_CANDIDATE_PLACEMENT_CONTAINER_ENTRIES],
  ["source map.entries", MAX_CANDIDATE_PLACEMENT_CONTAINER_ENTRIES],
]);

export class CandidatePlacementContractError extends Error {
  readonly code = "invalid-placement-contract" as const;
  readonly operationIndex = null;

  constructor(message: string) {
    super(message);
    this.name = "CandidatePlacementContractError";
  }
}

function contractError(cause: unknown): CandidatePlacementContractError {
  try {
    if (cause instanceof CandidatePlacementContractError) return cause;
    return new CandidatePlacementContractError(
      cause instanceof Error ? cause.message : String(cause),
    );
  } catch {
    return new CandidatePlacementContractError(
      "Candidate placement contract validation failed",
    );
  }
}

export type GenerationScope =
  | "greenfield-screen"
  | "greenfield-flow"
  | "extend-section"
  | "extend-screen";

export interface PlaceCandidateRootOperation {
  readonly kind: "placeCandidateRoot";
  readonly nodeId: string;
  readonly parentId: string | null;
  readonly index: number;
  readonly position: { readonly x: number; readonly y: number } | null;
}

export interface CandidatePlacementAuthorizationV1 {
  readonly schemaVersion: 1;
  readonly authorizationId: string;
  readonly authorizationHash: string;
  readonly sourceSnapshotHash: string;
  readonly scope: GenerationScope;
  readonly maxCreatedRoots: number;
  readonly target:
    | {
        readonly kind: "top-level-canvas";
        readonly pageId: string;
        readonly anchorRootId: string | null;
        readonly relation: "right-of" | "below" | "at-host-origin";
        readonly hostOrigin: { readonly x: number; readonly y: number };
        readonly gap: number;
        readonly expectedPageRootsHash: string;
      }
    | {
        readonly kind: "child-slot";
        readonly parentId: string;
        readonly anchorChildId: string | null;
        readonly relation: "before" | "after" | "append";
        readonly expectedParentHash: string;
        readonly expectedSiblingOrderHash: string;
        readonly expectedLayoutKind:
          | "horizontal-auto"
          | "vertical-auto"
          | "overlay";
      };
}

export interface CandidatePlacementRootBindingV1 {
  readonly candidateRootNodeId: string;
  readonly ordinal: number;
  readonly expectedRootHash: string;
}

export interface CandidatePlacementBindingV1 {
  readonly schemaVersion: 1;
  readonly candidateId: string;
  readonly authorizationHash: string;
  readonly prePlacementSnapshotHash: string;
  readonly rootBindings: readonly CandidatePlacementRootBindingV1[];
  readonly placementOperationHash: string;
  readonly postPlacementSnapshotHash: string;
}

export interface CandidatePlacementGuardV1 {
  readonly authorizationHash: string;
  readonly rootBindings: readonly CandidatePlacementRootBindingV1[];
  readonly placementOperationHash: string;
}

export interface CandidateOperationsArtifactV1 {
  readonly schemaVersion: 1;
  readonly effectiveSourceHash: string;
  readonly frozenTargetSnapshotHash: string;
  readonly operations: readonly CandidateOperation[];
}

export interface DesignProgramSourceMapV1 {
  readonly effectiveSourceHash: string;
  readonly entries: readonly {
    readonly sourceNodeId: string;
    readonly nativeNodeIds: readonly string[];
    readonly origin: "generated" | "authorized-component" | "authorized-fragment";
  }[];
}

type UnknownRecord = Record<string, unknown>;

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
  }
  return value;
}

function cloneInput(input: unknown, label: string): unknown {
  return cloneCanonicalJson(input, {
    label,
    maxBytes: MAX_CANDIDATE_PLACEMENT_INPUT_BYTES,
    beforeArrayAllocation: ({ path, length }) => {
      const maximum =
        ARRAY_LIMITS.get(path) ?? MAX_CANDIDATE_PLACEMENT_CONTAINER_ENTRIES;
      if (length > maximum) throw new Error(`${path} is too large`);
    },
    beforeObjectAllocation: ({ path, keyCount }) => {
      if (keyCount > MAX_CANDIDATE_PLACEMENT_CONTAINER_ENTRIES) {
        throw new Error(`${path} has too many fields`);
      }
    },
  });
}

function record(input: unknown, label: string): UnknownRecord {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new Error(`${label} must be an object`);
  }
  return input as UnknownRecord;
}

function exact(input: UnknownRecord, keys: readonly string[], label: string): void {
  const actual = Object.keys(input).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    throw new Error(`${label} must have exactly the keys ${expected.join(", ")}`);
  }
}

function identifier(input: unknown, label: string): string {
  if (typeof input !== "string" || input.length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  if (input.length > MAX_STRING_LENGTH) throw new Error(`${label} is too long`);
  if (RESERVED_ID_NAMES.has(input)) {
    throw new Error(`${label} must not be the reserved name "${input}"`);
  }
  return input;
}

function digest(input: unknown, label: string): string {
  if (typeof input !== "string" || !SHA_256_PATTERN.test(input)) {
    throw new Error(`${label} must be a lowercase sha256 digest`);
  }
  return input;
}

function integer(input: unknown, label: string, min: number, max: number): number {
  if (
    typeof input !== "number" ||
    !Number.isInteger(input) ||
    input < min ||
    input > max
  ) {
    throw new Error(`${label} must be an integer in range [${min}, ${max}]`);
  }
  return input;
}

function boundedNumber(
  input: unknown,
  label: string,
  min: number,
  max: number,
): number {
  if (typeof input !== "number" || !Number.isFinite(input) || input < min || input > max) {
    throw new Error(`${label} must be a finite number in range [${min}, ${max}]`);
  }
  return input;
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

function nullableIdentifier(input: unknown, label: string): string | null {
  return input === null ? null : identifier(input, label);
}

function parseRootBinding(input: unknown, label: string): CandidatePlacementRootBindingV1 {
  const value = record(input, label);
  exact(value, ["candidateRootNodeId", "ordinal", "expectedRootHash"], label);
  return {
    candidateRootNodeId: identifier(value.candidateRootNodeId, `${label}.candidateRootNodeId`),
    ordinal: integer(value.ordinal, `${label}.ordinal`, 0, MAX_CANDIDATE_PLACEMENT_ROOTS - 1),
    expectedRootHash: digest(value.expectedRootHash, `${label}.expectedRootHash`),
  };
}

function parseRootBindings(
  input: unknown,
  label: string,
): readonly CandidatePlacementRootBindingV1[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error(`${label} must be a non-empty array`);
  }
  if (input.length > MAX_CANDIDATE_PLACEMENT_ROOTS) {
    throw new Error(`${label} has too many roots`);
  }
  const rootIds = new Set<string>();
  const bindings = input.map((entry, index) => {
    const binding = parseRootBinding(entry, `${label}[${index}]`);
    if (binding.ordinal !== index) {
      throw new Error(`${label} ordinals must be contiguous and ordered from zero`);
    }
    if (rootIds.has(binding.candidateRootNodeId)) {
      throw new Error(`${label} has duplicate candidate root id "${binding.candidateRootNodeId}"`);
    }
    rootIds.add(binding.candidateRootNodeId);
    return deepFreeze(binding);
  });
  return deepFreeze(bindings);
}

function parseTarget(input: unknown): CandidatePlacementAuthorizationV1["target"] {
  const value = record(input, "authorization.target");
  if (value.kind === "top-level-canvas") {
    exact(
      value,
      [
        "kind",
        "pageId",
        "anchorRootId",
        "relation",
        "hostOrigin",
        "gap",
        "expectedPageRootsHash",
      ],
      "authorization.target",
    );
    const hostOrigin = record(value.hostOrigin, "authorization.target.hostOrigin");
    exact(hostOrigin, ["x", "y"], "authorization.target.hostOrigin");
    return deepFreeze({
      kind: "top-level-canvas",
      pageId: identifier(value.pageId, "authorization.target.pageId"),
      anchorRootId: nullableIdentifier(value.anchorRootId, "authorization.target.anchorRootId"),
      relation: enumeration(
        value.relation,
        ["right-of", "below", "at-host-origin"],
        "authorization.target.relation",
      ),
      hostOrigin: deepFreeze({
        x: boundedNumber(
          hostOrigin.x,
          "authorization.target.hostOrigin.x",
          -MAX_CANDIDATE_PLACEMENT_COORDINATE,
          MAX_CANDIDATE_PLACEMENT_COORDINATE,
        ),
        y: boundedNumber(
          hostOrigin.y,
          "authorization.target.hostOrigin.y",
          -MAX_CANDIDATE_PLACEMENT_COORDINATE,
          MAX_CANDIDATE_PLACEMENT_COORDINATE,
        ),
      }),
      gap: boundedNumber(
        value.gap,
        "authorization.target.gap",
        0,
        MAX_CANDIDATE_PLACEMENT_GAP,
      ),
      expectedPageRootsHash: digest(
        value.expectedPageRootsHash,
        "authorization.target.expectedPageRootsHash",
      ),
    });
  }
  if (value.kind === "child-slot") {
    exact(
      value,
      [
        "kind",
        "parentId",
        "anchorChildId",
        "relation",
        "expectedParentHash",
        "expectedSiblingOrderHash",
        "expectedLayoutKind",
      ],
      "authorization.target",
    );
    return deepFreeze({
      kind: "child-slot",
      parentId: identifier(value.parentId, "authorization.target.parentId"),
      anchorChildId: nullableIdentifier(value.anchorChildId, "authorization.target.anchorChildId"),
      relation: enumeration(value.relation, ["before", "after", "append"], "authorization.target.relation"),
      expectedParentHash: digest(value.expectedParentHash, "authorization.target.expectedParentHash"),
      expectedSiblingOrderHash: digest(
        value.expectedSiblingOrderHash,
        "authorization.target.expectedSiblingOrderHash",
      ),
      expectedLayoutKind: enumeration(
        value.expectedLayoutKind,
        ["horizontal-auto", "vertical-auto", "overlay"],
        "authorization.target.expectedLayoutKind",
      ),
    });
  }
  throw new Error("authorization.target.kind is invalid");
}

export function hashCandidatePlacementAuthorizationPayload(
  input: Omit<CandidatePlacementAuthorizationV1, "authorizationHash">,
): string {
  return hashCanonicalJsonValue({
    schemaVersion: input.schemaVersion,
    authorizationId: input.authorizationId,
    sourceSnapshotHash: input.sourceSnapshotHash,
    scope: input.scope,
    maxCreatedRoots: input.maxCreatedRoots,
    target: input.target,
  });
}

function parseCandidatePlacementAuthorizationValue(
  input: unknown,
): CandidatePlacementAuthorizationV1 {
  const value = record(cloneInput(input, "authorization"), "authorization");
  exact(
    value,
    [
      "schemaVersion",
      "authorizationId",
      "authorizationHash",
      "sourceSnapshotHash",
      "scope",
      "maxCreatedRoots",
      "target",
    ],
    "authorization",
  );
  if (value.schemaVersion !== 1) throw new Error("authorization.schemaVersion must be 1");
  const payload = {
    schemaVersion: 1 as const,
    authorizationId: identifier(value.authorizationId, "authorization.authorizationId"),
    sourceSnapshotHash: digest(value.sourceSnapshotHash, "authorization.sourceSnapshotHash"),
    scope: enumeration(
      value.scope,
      ["greenfield-screen", "greenfield-flow", "extend-section", "extend-screen"],
      "authorization.scope",
    ),
    maxCreatedRoots: integer(
      value.maxCreatedRoots,
      "authorization.maxCreatedRoots",
      1,
      MAX_CANDIDATE_PLACEMENT_ROOTS,
    ),
    target: parseTarget(value.target),
  };
  const authorizationHash = digest(value.authorizationHash, "authorization.authorizationHash");
  if (authorizationHash !== hashCandidatePlacementAuthorizationPayload(payload)) {
    throw new Error("authorizationHash does not match the authorization payload hash");
  }
  return deepFreeze({ ...payload, authorizationHash });
}

export function parseCandidatePlacementAuthorization(
  input: unknown,
): CandidatePlacementAuthorizationV1 {
  try {
    return parseCandidatePlacementAuthorizationValue(input);
  } catch (cause) {
    throw contractError(cause);
  }
}

export function hashCandidatePlacementBinding(
  input: CandidatePlacementBindingV1,
): string {
  return hashCanonicalJsonValue(input);
}

export function hashCandidateOperations(input: unknown): string {
  try {
    const snapshot = cloneInput(input, "candidate operations");
    return hashCanonicalJsonValue(parseCandidateOperations(snapshot));
  } catch (cause) {
    throw contractError(cause);
  }
}

function parseCandidatePlacementBindingValue(
  input: unknown,
): CandidatePlacementBindingV1 {
  const value = record(cloneInput(input, "binding"), "binding");
  exact(
    value,
    [
      "schemaVersion",
      "candidateId",
      "authorizationHash",
      "prePlacementSnapshotHash",
      "rootBindings",
      "placementOperationHash",
      "postPlacementSnapshotHash",
    ],
    "binding",
  );
  if (value.schemaVersion !== 1) throw new Error("binding.schemaVersion must be 1");
  return deepFreeze({
    schemaVersion: 1 as const,
    candidateId: identifier(value.candidateId, "binding.candidateId"),
    authorizationHash: digest(value.authorizationHash, "binding.authorizationHash"),
    prePlacementSnapshotHash: digest(value.prePlacementSnapshotHash, "binding.prePlacementSnapshotHash"),
    rootBindings: parseRootBindings(value.rootBindings, "binding.rootBindings"),
    placementOperationHash: digest(value.placementOperationHash, "binding.placementOperationHash"),
    postPlacementSnapshotHash: digest(value.postPlacementSnapshotHash, "binding.postPlacementSnapshotHash"),
  });
}

export function parseCandidatePlacementBinding(
  input: unknown,
): CandidatePlacementBindingV1 {
  try {
    return parseCandidatePlacementBindingValue(input);
  } catch (cause) {
    throw contractError(cause);
  }
}

function parseCandidatePlacementGuardValue(input: unknown): CandidatePlacementGuardV1 {
  const value = record(cloneInput(input, "guard"), "guard");
  exact(value, ["authorizationHash", "rootBindings", "placementOperationHash"], "guard");
  return deepFreeze({
    authorizationHash: digest(value.authorizationHash, "guard.authorizationHash"),
    rootBindings: parseRootBindings(value.rootBindings, "guard.rootBindings"),
    placementOperationHash: digest(value.placementOperationHash, "guard.placementOperationHash"),
  });
}

export function parseCandidatePlacementGuard(
  input: unknown,
): CandidatePlacementGuardV1 {
  try {
    return parseCandidatePlacementGuardValue(input);
  } catch (cause) {
    throw contractError(cause);
  }
}

export function guardFromCandidatePlacementBinding(
  input: CandidatePlacementBindingV1,
): CandidatePlacementGuardV1 {
  return parseCandidatePlacementGuard({
    authorizationHash: input.authorizationHash,
    rootBindings: input.rootBindings,
    placementOperationHash: input.placementOperationHash,
  });
}

function parseCandidateOperationsArtifactValue(
  input: unknown,
): CandidateOperationsArtifactV1 {
  const value = record(cloneInput(input, "operations artifact"), "operations artifact");
  exact(
    value,
    ["schemaVersion", "effectiveSourceHash", "frozenTargetSnapshotHash", "operations"],
    "operations artifact",
  );
  if (value.schemaVersion !== 1) throw new Error("operations artifact.schemaVersion must be 1");
  return deepFreeze({
    schemaVersion: 1 as const,
    effectiveSourceHash: digest(value.effectiveSourceHash, "operations artifact.effectiveSourceHash"),
    frozenTargetSnapshotHash: digest(
      value.frozenTargetSnapshotHash,
      "operations artifact.frozenTargetSnapshotHash",
    ),
    operations: parseCandidateOperations(value.operations),
  });
}

export function parseCandidateOperationsArtifact(
  input: unknown,
): CandidateOperationsArtifactV1 {
  try {
    return parseCandidateOperationsArtifactValue(input);
  } catch (cause) {
    throw contractError(cause);
  }
}

function parseDesignProgramSourceMapValue(input: unknown): DesignProgramSourceMapV1 {
  const value = record(cloneInput(input, "source map"), "source map");
  exact(value, ["effectiveSourceHash", "entries"], "source map");
  if (!Array.isArray(value.entries)) throw new Error("source map.entries must be an array");
  const sourceIds = new Set<string>();
  const nativeIds = new Set<string>();
  const entries = value.entries.map((entry, index) => {
    const label = `source map.entries[${index}]`;
    const candidate = record(entry, label);
    exact(candidate, ["sourceNodeId", "nativeNodeIds", "origin"], label);
    const sourceNodeId = identifier(candidate.sourceNodeId, `${label}.sourceNodeId`);
    if (sourceIds.has(sourceNodeId)) throw new Error(`${label} has duplicate source node id`);
    sourceIds.add(sourceNodeId);
    if (!Array.isArray(candidate.nativeNodeIds)) {
      throw new Error(`${label}.nativeNodeIds must be an array`);
    }
    const entryNativeIds = new Set<string>();
    const parsedNativeIds = candidate.nativeNodeIds.map((nativeNodeId, nativeIndex) => {
      const id = identifier(nativeNodeId, `${label}.nativeNodeIds[${nativeIndex}]`);
      if (entryNativeIds.has(id) || nativeIds.has(id)) {
        throw new Error(`${label} has duplicate native node id`);
      }
      entryNativeIds.add(id);
      nativeIds.add(id);
      return id;
    });
    return deepFreeze({
      sourceNodeId,
      nativeNodeIds: deepFreeze(parsedNativeIds),
      origin: enumeration(
        candidate.origin,
        ["generated", "authorized-component", "authorized-fragment"],
        `${label}.origin`,
      ),
    });
  });
  return deepFreeze({
    effectiveSourceHash: digest(value.effectiveSourceHash, "source map.effectiveSourceHash"),
    entries: deepFreeze(entries),
  });
}

export function parseDesignProgramSourceMap(input: unknown): DesignProgramSourceMapV1 {
  try {
    return parseDesignProgramSourceMapValue(input);
  } catch (cause) {
    throw contractError(cause);
  }
}
