import { cloneCanonicalJson } from "@repo/shared";
import type { CandidateOperationEnvelope } from "./candidateOperation";
import {
  CandidatePlacementContractError,
  parseCandidatePlacementAuthorization,
  parseCandidatePlacementGuard,
  type CandidatePlacementAuthorizationV1,
  type CandidatePlacementGuardV1,
} from "./candidatePlacementContracts";

const MAX_CANDIDATE_AUTHORITY_BYTES = 8 * 1024 * 1024;
const MAX_CANDIDATE_AUTHORITY_CONTAINER_ENTRIES = 10_000;

/**
 * The executor's three closed authority modes (§16.1:2855-2866). Authority is
 * DATA handed to the one executor, never a second interpreter — P4 adds
 * `candidate-place` to this union and to `assertAuthority` below, and nothing
 * else in the codebase gains a mode.
 */
export type CandidateAuthorityV1 =
  | { readonly mode: "candidate-create" }
  | {
      readonly mode: "candidate-patch";
      readonly parentSourceMapHash: string;
      readonly mutableBaseNodeIds: readonly string[];
      readonly protectedProjectNodeIds: readonly string[];
      readonly preconditions: readonly NativePatchPreconditionV1[];
    }
  | {
      readonly mode: "candidate-place";
      readonly authorization: CandidatePlacementAuthorizationV1;
      readonly guard: CandidatePlacementGuardV1;
    };

/** §20.3:3344-3358. Checked against the hydrated frozen graph in `patchPreconditions.ts`. */
export type NativePatchPreconditionV1 =
  | {
      readonly kind: "node-hash";
      readonly nodeId: string;
      readonly expectedHash: string;
    }
  | {
      readonly kind: "parent";
      readonly nodeId: string;
      readonly expectedParentId: string;
    }
  | {
      readonly kind: "source-map";
      readonly sourceNodeId: string;
      readonly expectedNativeNodeIds: readonly string[];
    };

export class CandidateAuthorityError extends Error {
  readonly code = "authority-violation" as const;
  readonly operationIndex: number | null;

  constructor(operationIndex: number | null, message: string) {
    super(message);
    this.name = "CandidateAuthorityError";
    this.operationIndex = operationIndex;
  }
}

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new CandidateAuthorityError(
      null,
      `${label} must be a non-empty string`,
    );
  }
  return value;
}

function requireSha256(value: unknown, label: string): string {
  const digest = requireString(value, label);
  if (!/^sha256:[0-9a-f]{64}$/.test(digest)) {
    throw new CandidateAuthorityError(
      null,
      `${label} must be a lowercase sha256 digest`,
    );
  }
  return digest;
}

function requireStringArray(value: unknown, label: string): readonly string[] {
  if (!Array.isArray(value)) {
    throw new CandidateAuthorityError(null, `${label} must be an array`);
  }
  return Object.freeze(
    value.map((entry, index) => requireString(entry, `${label}[${index}]`)),
  );
}

function requireExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
  label: string,
): void {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (
    actual.length !== expected.length ||
    actual.some((key, index) => key !== expected[index])
  ) {
    throw new CandidateAuthorityError(
      null,
      `${label} must have exactly the keys ${expected.join(", ")}`,
    );
  }
}

/**
 * Capture the complete untrusted authority value before mode dispatch. This
 * makes every closed mode equally immune to accessor, prototype, cycle, and
 * oversized-container inputs rather than relying on the individual mode
 * parsers to happen to protect their nested fields.
 */
function cloneAuthorityInput(input: unknown): unknown {
  try {
    return cloneCanonicalJson(input, {
      label: "authority",
      maxBytes: MAX_CANDIDATE_AUTHORITY_BYTES,
      beforeArrayAllocation: ({ path, length }) => {
        if (length > MAX_CANDIDATE_AUTHORITY_CONTAINER_ENTRIES) {
          throw new Error(`${path} is too large`);
        }
      },
      beforeObjectAllocation: ({ path, keyCount }) => {
        if (keyCount > MAX_CANDIDATE_AUTHORITY_CONTAINER_ENTRIES) {
          throw new Error(`${path} has too many fields`);
        }
      },
    });
  } catch (cause) {
    throw new CandidateAuthorityError(
      null,
      cause instanceof Error
        ? `Invalid authority: ${cause.message}`
        : "Invalid authority",
    );
  }
}

function parsePrecondition(
  value: unknown,
  label: string,
): NativePatchPreconditionV1 {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new CandidateAuthorityError(null, `${label} must be an object`);
  }
  const record = value as Record<string, unknown>;
  switch (record.kind) {
    case "node-hash":
      requireExactKeys(record, ["kind", "nodeId", "expectedHash"], label);
      return Object.freeze({
        kind: "node-hash" as const,
        nodeId: requireString(record.nodeId, `${label}.nodeId`),
        expectedHash: requireString(
          record.expectedHash,
          `${label}.expectedHash`,
        ),
      });
    case "parent":
      requireExactKeys(record, ["kind", "nodeId", "expectedParentId"], label);
      return Object.freeze({
        kind: "parent" as const,
        nodeId: requireString(record.nodeId, `${label}.nodeId`),
        expectedParentId: requireString(
          record.expectedParentId,
          `${label}.expectedParentId`,
        ),
      });
    case "source-map":
      requireExactKeys(
        record,
        ["kind", "sourceNodeId", "expectedNativeNodeIds"],
        label,
      );
      return Object.freeze({
        kind: "source-map" as const,
        sourceNodeId: requireString(
          record.sourceNodeId,
          `${label}.sourceNodeId`,
        ),
        expectedNativeNodeIds: requireStringArray(
          record.expectedNativeNodeIds,
          `${label}.expectedNativeNodeIds`,
        ),
      });
    default:
      throw new CandidateAuthorityError(
        null,
        `${label}.kind is not a known precondition kind`,
      );
  }
}

/**
 * Trust boundary for the authority object itself. Exact keys, no extras, deep
 * frozen — the same posture `parseCandidateOperations` takes for the batch,
 * because this input is equally untrusted.
 */
export function parseCandidateAuthority(input: unknown): CandidateAuthorityV1 {
  if (input === undefined || input === null) {
    return Object.freeze({ mode: "candidate-create" as const });
  }
  const cloned = cloneAuthorityInput(input);
  if (typeof cloned !== "object" || Array.isArray(cloned)) {
    throw new CandidateAuthorityError(null, "Authority must be an object");
  }
  const record = cloned as Record<string, unknown>;
  if (record.mode === "candidate-create") {
    requireExactKeys(record, ["mode"], "authority");
    return Object.freeze({ mode: "candidate-create" as const });
  }
  if (record.mode === "candidate-patch") {
    requireExactKeys(
      record,
      [
        "mode",
        "parentSourceMapHash",
        "mutableBaseNodeIds",
        "protectedProjectNodeIds",
        "preconditions",
      ],
      "authority",
    );
    if (!Array.isArray(record.preconditions)) {
      throw new CandidateAuthorityError(
        null,
        "authority.preconditions must be an array",
      );
    }
    return Object.freeze({
      mode: "candidate-patch" as const,
      parentSourceMapHash: requireSha256(
        record.parentSourceMapHash,
        "authority.parentSourceMapHash",
      ),
      mutableBaseNodeIds: requireStringArray(
        record.mutableBaseNodeIds,
        "authority.mutableBaseNodeIds",
      ),
      protectedProjectNodeIds: requireStringArray(
        record.protectedProjectNodeIds,
        "authority.protectedProjectNodeIds",
      ),
      preconditions: Object.freeze(
        record.preconditions.map((entry, index) =>
          parsePrecondition(entry, `authority.preconditions[${index}]`),
        ),
      ),
    });
  }
  if (record.mode === "candidate-place") {
    requireExactKeys(record, ["mode", "authorization", "guard"], "authority");
    try {
      const authorization = parseCandidatePlacementAuthorization(
        record.authorization,
      );
      const guard = parseCandidatePlacementGuard(record.guard);
      if (authorization.authorizationHash !== guard.authorizationHash) {
        throw new CandidateAuthorityError(
          null,
          "candidate-place authorization hash must equal the guard authorization hash",
        );
      }
      return Object.freeze({
        mode: "candidate-place" as const,
        authorization,
        guard,
      });
    } catch (cause) {
      if (
        cause instanceof CandidateAuthorityError ||
        cause instanceof CandidatePlacementContractError
      ) {
        throw cause;
      }
      throw new CandidateAuthorityError(
        null,
        cause instanceof Error
          ? `Invalid candidate-place authority: ${cause.message}`
          : "Invalid candidate-place authority",
      );
    }
  }
  throw new CandidateAuthorityError(
    null,
    `Unknown authority mode "${String(record.mode)}"`,
  );
}

/**
 * The mutable region an authority grants: base node ids the batch may touch
 * WITHOUT having declared them. The one place a mode maps to its region, so
 * when P4 adds `candidate-place` every consumer widens together instead of one
 * of them being forgotten.
 */
export function mutableRegionOfAuthority(
  authority: CandidateAuthorityV1,
): ReadonlySet<string> {
  return new Set(
    authority.mode === "candidate-patch" ? authority.mutableBaseNodeIds : [],
  );
}

/**
 * The one definition of "this batch may touch this id": it either declared the
 * id itself, or the id lies in the mutable region its authority granted.
 *
 * Shared on purpose. `assertAuthority` ENFORCES this predicate and
 * `assertCandidateReferenceOrder` must agree with it exactly — the latter runs
 * second, so if the two ever drifted it would silently become the stricter gate
 * and reject, under a reference diagnostic, batches that authority had already
 * approved. Reading the rule from one function makes that drift unexpressible.
 */
export function isTouchableNodeId(
  id: string,
  declared: ReadonlySet<string>,
  mutableRegion: ReadonlySet<string>,
): boolean {
  return declared.has(id) || mutableRegion.has(id);
}

const PATCH_VARIABLE_NAMESPACE_AUTHORING_KINDS: ReadonlySet<
  CandidateOperationEnvelope["kind"]
> = new Set([
  "createVariableSet",
  "setVariable",
  "createVariableCollection",
  "addVariableMode",
  "setActiveVariableMode",
]);

/**
 * Decide, from the cheap envelope pass alone, whether every id this batch
 * touches is one the batch is ALLOWED to touch.
 *
 * `frozenNodeIds` is the id set of the frozen source snapshot — the backstop
 * that makes the protected set trustworthy. A caller cannot widen its own
 * authority by omitting an id from `protectedProjectNodeIds`, because anything
 * in the frozen snapshot and not in `mutableBaseNodeIds` is protected anyway.
 *
 * Never early-returns: every envelope is checked, so no entry can slip past
 * because an earlier one was unusable. Authority does not rely on a second gate.
 */
export function assertAuthority(
  envelopes: readonly CandidateOperationEnvelope[],
  authority: CandidateAuthorityV1,
  frozenNodeIds: ReadonlySet<string>,
): void {
  const mutable = mutableRegionOfAuthority(authority);
  const protectedIds = new Set<string>(frozenNodeIds);

  if (authority.mode === "candidate-place") {
    assertPlacementSuffix(envelopes, authority);
  }

  if (authority.mode === "candidate-patch") {
    const claimedProtected = new Set(authority.protectedProjectNodeIds);
    for (const id of authority.mutableBaseNodeIds) {
      if (frozenNodeIds.has(id)) {
        throw new CandidateAuthorityError(
          null,
          `Mutable base node "${id}" belongs to the frozen source project and can never be mutable`,
        );
      }
      // The dual of the frozen overlap above. A self-contradicting authority is
      // refused rather than resolved toward the more permissive reading, and the
      // frozen snapshot cannot catch this one: protectedProjectNodeIds exists
      // precisely for project nodes that are NOT in the frozen snapshot.
      if (claimedProtected.has(id)) {
        throw new CandidateAuthorityError(
          null,
          `Node "${id}" is named in both mutableBaseNodeIds and protectedProjectNodeIds and cannot be both mutable and protected`,
        );
      }
    }
    for (const id of claimedProtected) protectedIds.add(id);
  }

  const declared = new Set<string>();

  const requireTouchable = (
    id: string | null,
    index: number,
    role: string,
  ): void => {
    if (id === null) return;
    if (isTouchableNodeId(id, declared, mutable)) return;
    if (protectedIds.has(id)) {
      throw new CandidateAuthorityError(
        index,
        `${role} "${id}" is a protected node and cannot be touched under ${authority.mode}`,
      );
    }
    throw new CandidateAuthorityError(
      index,
      `${role} "${id}" was not created by this batch and is not authorized under ${authority.mode}`,
    );
  };

  for (const envelope of envelopes) {
    if (
      envelope.kind === "placeCandidateRoot" &&
      authority.mode !== "candidate-place"
    ) {
      throw new CandidateAuthorityError(
        envelope.index,
        `Operation kind "${envelope.kind}" is not authorized under ${authority.mode}`,
      );
    }
    // P3A defines authority over NODES only. These global variable-namespace
    // writes carry no node target, so allowing them under patch would bypass
    // the mutable/protected region entirely. Node-level `applyVariable` stays
    // governed by `requireTouchable` below.
    if (
      authority.mode === "candidate-patch" &&
      PATCH_VARIABLE_NAMESPACE_AUTHORING_KINDS.has(envelope.kind)
    ) {
      throw new CandidateAuthorityError(
        envelope.index,
        `Operation kind "${envelope.kind}" authors the global variable namespace and is not authorized under ${authority.mode}`,
      );
    }
    // §20.3 — a patch operation must target the mutable region or create a
    // child inside it. A parentless insert creates a new ROOT, which leaves
    // that region entirely, so `requireTouchable`'s null short-circuit would
    // otherwise wave it through. Root creation is exactly what a create batch
    // is for, so `candidate-create` is unaffected.
    if (
      authority.mode === "candidate-patch" &&
      envelope.kind === "insertNode" &&
      envelope.parentNodeId === null
    ) {
      throw new CandidateAuthorityError(
        envelope.index,
        `Operation inserts a root node, which is outside the mutable region and not authorized under ${authority.mode}`,
      );
    }
    // The same rule for the one kind the guard above cannot express. A
    // `createInstance` operation is `{ nodeId, componentId }` — it carries no
    // parent field at all, and the executor roots the instance it builds — so
    // it has no parent slot to read and can NEVER land inside the mutable
    // region. It is therefore refused outright under patch rather than
    // conditionally. `candidate-create` is unaffected: rooting instances is
    // exactly what a create batch is for.
    if (
      authority.mode === "candidate-patch" &&
      envelope.kind === "createInstance"
    ) {
      throw new CandidateAuthorityError(
        envelope.index,
        `Operation creates a component instance, which can only be a root node and therefore lies outside the mutable region, and is not authorized under ${authority.mode}`,
      );
    }
    requireTouchable(envelope.targetNodeId, envelope.index, "Operation target");
    const authorizedPlacementParent =
      authority.mode === "candidate-place"
        ? placementParentId(authority.authorization)
        : null;
    if (
      !(
        authority.mode === "candidate-place" &&
        envelope.kind === "placeCandidateRoot" &&
        envelope.parentNodeId === authorizedPlacementParent
      )
    ) {
      requireTouchable(envelope.parentNodeId, envelope.index, "Operation parent");
    }
    if (envelope.declaresNodeId !== null) {
      if (protectedIds.has(envelope.declaresNodeId)) {
        throw new CandidateAuthorityError(
          envelope.index,
          `Declared node "${envelope.declaresNodeId}" collides with a protected node id`,
        );
      }
      declared.add(envelope.declaresNodeId);
    }
  }
}

function placementParentId(
  authorization: CandidatePlacementAuthorizationV1,
): string | null {
  return authorization.target.kind === "child-slot"
    ? authorization.target.parentId
    : null;
}

/**
 * A placement suffix is a grammar, not a series of independent permissions.
 * Scan the entire batch before rejecting so a malformed early suffix entry can
 * never make later entries invisible to the terminal-suffix check.
 */
function assertPlacementSuffix(
  envelopes: readonly CandidateOperationEnvelope[],
  authority: Extract<CandidateAuthorityV1, { mode: "candidate-place" }>,
): void {
  const expectedParentId = placementParentId(authority.authorization);
  let firstPlacementIndex: number | null = null;
  let placementCount = 0;
  let violation: CandidateAuthorityError | null = null;

  const reject = (index: number | null, message: string): void => {
    violation ??= new CandidateAuthorityError(index, message);
  };

  for (const envelope of envelopes) {
    if (envelope.kind !== "placeCandidateRoot") {
      if (firstPlacementIndex !== null) {
        reject(
          envelope.index,
          `Operation kind "${envelope.kind}" follows the placement suffix`,
        );
      }
      continue;
    }

    firstPlacementIndex ??= envelope.index;
    const binding = authority.guard.rootBindings[placementCount];
    if (!binding) {
      reject(
        envelope.index,
        "Placement suffix contains more operations than the placement guard binds",
      );
    } else if (envelope.targetNodeId !== binding.candidateRootNodeId) {
      reject(
        envelope.index,
        `Placement root "${String(envelope.targetNodeId)}" does not match binding ordinal ${placementCount}`,
      );
    }
    if (envelope.parentNodeId !== expectedParentId) {
      reject(
        envelope.index,
        `Placement parent "${String(envelope.parentNodeId)}" does not match the authorized parent`,
      );
    }
    placementCount += 1;
  }

  if (firstPlacementIndex === null) {
    reject(
      null,
      "candidate-place requires a non-empty terminal placement suffix",
    );
  } else if (placementCount !== authority.guard.rootBindings.length) {
    reject(
      firstPlacementIndex,
      "Placement suffix must contain exactly one operation for every guarded root",
    );
  }

  if (violation) throw violation;
}
