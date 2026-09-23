import { getNodeWorldBounds } from "@repo/engine/geometry";
import type { SceneGraphLike } from "@repo/engine/scene";
import { hashCanonicalJsonValue } from "@repo/shared";
import {
  CandidateCommitContractError,
} from "./candidateCommitContracts";
import {
  hashCandidateOperations,
  hashCandidatePlacementBinding,
  parseCandidatePlacementAuthorization,
  parseCandidatePlacementBinding,
  type CandidatePlacementAuthorizationV1,
  type CandidatePlacementBindingV1,
  type CandidatePlacementRootBindingV1,
} from "./candidatePlacementContracts";
import {
  hashPlacementParentRecord,
} from "./candidatePlacementFingerprints";

const RELEVANT_TARGET_DOMAIN =
  "frontier-candidate-commit-relevant-target-v1";
const PLACEMENT_STATE_DOMAIN =
  "frontier-candidate-commit-placement-state-v1";
const MAX_IDENTIFIER_LENGTH = 16_384;
const RESERVED_ID_NAMES = new Set(["__proto__", "constructor", "prototype"]);

export interface CandidateCommitTopLevelTargetStateV1 {
  readonly schemaVersion: 1;
  readonly kind: "top-level-canvas";
  readonly logicalPageId: string;
  readonly rootIds: readonly string[];
  readonly relation: "right-of" | "below" | "at-host-origin";
  readonly anchorRootId: string | null;
  readonly anchorWorldBounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly hostOrigin: { readonly x: number; readonly y: number };
  readonly gap: number;
}

export interface CandidateCommitChildSlotTargetStateV1 {
  readonly schemaVersion: 1;
  readonly kind: "child-slot";
  readonly logicalPageId: string;
  readonly parentId: string;
  readonly parentRecordHash: string;
  readonly childIds: readonly string[];
  readonly layoutKind: "horizontal-auto" | "vertical-auto" | "overlay";
  readonly relation: "before" | "after" | "append";
  readonly anchorChildId: string | null;
}

export type CandidateCommitRelevantTargetStateV1 =
  | CandidateCommitTopLevelTargetStateV1
  | CandidateCommitChildSlotTargetStateV1;

export interface CandidateCommitPlacementRootStateV1
  extends CandidatePlacementRootBindingV1 {
  readonly exists: boolean;
}

export interface CandidateCommitPlacementStateV1 {
  readonly schemaVersion: 1;
  readonly logicalPageId: string;
  readonly authorizationHash: string;
  readonly placementBindingHash: string;
  readonly operationHash: string;
  readonly placementOperationHash: string;
  readonly relevantTargetHash: string;
  readonly rootBindings: readonly CandidateCommitPlacementRootStateV1[];
}

export interface ObserveCandidateCommitRelevantTargetInput {
  readonly graph: SceneGraphLike;
  readonly logicalPageId: string;
  readonly authorization: unknown;
}

export interface ObserveCandidateCommitPlacementStateInput
  extends ObserveCandidateCommitRelevantTargetInput {
  readonly placementBinding: unknown;
  readonly operations: unknown;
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

function commitContractError(cause: unknown): CandidateCommitContractError {
  try {
    if (cause instanceof CandidateCommitContractError) return cause;
    return new CandidateCommitContractError(
      cause instanceof Error ? cause.message : String(cause),
    );
  } catch {
    return new CandidateCommitContractError(
      "Candidate commit fingerprint observation failed",
    );
  }
}

function logicalPageId(input: unknown): string {
  if (
    typeof input !== "string" ||
    input.length === 0 ||
    input.length > MAX_IDENTIFIER_LENGTH ||
    RESERVED_ID_NAMES.has(input)
  ) {
    throw new Error("logicalPageId must be a safe non-empty bounded identifier");
  }
  return input;
}

function finite(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new Error(`${label} must be finite`);
  return value;
}

function layoutKind(
  parent: NonNullable<ReturnType<SceneGraphLike["getNode"]>>,
): "horizontal-auto" | "vertical-auto" | "overlay" {
  const direction = parent.components.children?.flexLayout?.direction;
  if (direction === "horizontal") return "horizontal-auto";
  if (direction === "vertical") return "vertical-auto";
  return "overlay";
}

function observeParsedRelevantTarget(input: {
  readonly graph: SceneGraphLike;
  readonly logicalPageId: string;
  readonly authorization: CandidatePlacementAuthorizationV1;
}): CandidateCommitRelevantTargetStateV1 {
  const { graph, authorization } = input;
  const pageId = logicalPageId(input.logicalPageId);
  const target = authorization.target;
  if (target.kind === "top-level-canvas") {
    if (target.pageId !== pageId) {
      throw new Error(
        `logicalPageId "${pageId}" does not match authorized page "${target.pageId}"`,
      );
    }
    const rootIds = [...graph.getChildIdsLive(null)];
    const anchorRequired =
      target.relation === "right-of" || target.relation === "below";
    if (anchorRequired !== (target.anchorRootId !== null)) {
      throw new Error("top-level relation has a contradictory anchor");
    }
    let anchorWorldBounds: CandidateCommitTopLevelTargetStateV1["anchorWorldBounds"] =
      null;
    if (target.anchorRootId !== null) {
      if (
        !rootIds.includes(target.anchorRootId) ||
        !graph.getNode(target.anchorRootId)
      ) {
        throw new Error(
          `top-level anchor "${target.anchorRootId}" is unavailable`,
        );
      }
      const bounds = getNodeWorldBounds(graph, target.anchorRootId);
      anchorWorldBounds = deepFreeze({
        x: finite(bounds.x, "anchor bounds.x"),
        y: finite(bounds.y, "anchor bounds.y"),
        width: finite(bounds.width, "anchor bounds.width"),
        height: finite(bounds.height, "anchor bounds.height"),
      });
    }
    return deepFreeze({
      schemaVersion: 1,
      kind: "top-level-canvas",
      logicalPageId: pageId,
      rootIds: deepFreeze(rootIds),
      relation: target.relation,
      anchorRootId: target.anchorRootId,
      anchorWorldBounds,
      hostOrigin: deepFreeze({
        x: target.hostOrigin.x,
        y: target.hostOrigin.y,
      }),
      gap: target.gap,
    });
  }

  const parent = graph.getNode(target.parentId);
  if (!parent) {
    throw new Error(`child-slot parent "${target.parentId}" is unavailable`);
  }
  const childIds = [...graph.getChildIdsLive(parent.id)];
  const anchorRequired =
    target.relation === "before" || target.relation === "after";
  if (anchorRequired !== (target.anchorChildId !== null)) {
    throw new Error("child-slot relation has a contradictory anchor");
  }
  return deepFreeze({
    schemaVersion: 1,
    kind: "child-slot",
    logicalPageId: pageId,
    parentId: parent.id,
    parentRecordHash: hashPlacementParentRecord(graph, parent.id),
    childIds: deepFreeze(childIds),
    layoutKind: layoutKind(parent),
    relation: target.relation,
    anchorChildId: target.anchorChildId,
  });
}

export function observeCandidateCommitRelevantTarget(
  input: ObserveCandidateCommitRelevantTargetInput,
): CandidateCommitRelevantTargetStateV1 {
  try {
    const authorization = parseCandidatePlacementAuthorization(
      input.authorization,
    );
    return observeParsedRelevantTarget({
      graph: input.graph,
      logicalPageId: input.logicalPageId,
      authorization,
    });
  } catch (cause) {
    throw commitContractError(cause);
  }
}

function hashRelevantTargetState(
  state: CandidateCommitRelevantTargetStateV1,
): string {
  return hashCanonicalJsonValue({
    domain: RELEVANT_TARGET_DOMAIN,
    value: state,
  });
}

export function hashCandidateCommitRelevantTarget(
  input: ObserveCandidateCommitRelevantTargetInput,
): string {
  return hashRelevantTargetState(observeCandidateCommitRelevantTarget(input));
}

function observeParsedPlacementState(input: {
  readonly graph: SceneGraphLike;
  readonly logicalPageId: string;
  readonly authorization: CandidatePlacementAuthorizationV1;
  readonly placementBinding: CandidatePlacementBindingV1;
  readonly operations: unknown;
}): CandidateCommitPlacementStateV1 {
  if (
    input.placementBinding.authorizationHash !==
    input.authorization.authorizationHash
  ) {
    throw new Error(
      "placement binding does not carry the supplied authorization hash",
    );
  }
  const relevantTarget = observeParsedRelevantTarget(input);
  return deepFreeze({
    schemaVersion: 1,
    logicalPageId: logicalPageId(input.logicalPageId),
    authorizationHash: input.authorization.authorizationHash,
    placementBindingHash: hashCandidatePlacementBinding(
      input.placementBinding,
    ),
    operationHash: hashCandidateOperations(input.operations),
    placementOperationHash: input.placementBinding.placementOperationHash,
    relevantTargetHash: hashRelevantTargetState(relevantTarget),
    rootBindings: deepFreeze(
      input.placementBinding.rootBindings.map((binding) =>
        deepFreeze({
          candidateRootNodeId: binding.candidateRootNodeId,
          ordinal: binding.ordinal,
          expectedRootHash: binding.expectedRootHash,
          exists: input.graph.getNode(binding.candidateRootNodeId) !== undefined,
        }),
      ),
    ),
  });
}

export function observeCandidateCommitPlacementState(
  input: ObserveCandidateCommitPlacementStateInput,
): CandidateCommitPlacementStateV1 {
  try {
    const authorization = parseCandidatePlacementAuthorization(
      input.authorization,
    );
    const placementBinding = parseCandidatePlacementBinding(
      input.placementBinding,
    );
    return observeParsedPlacementState({
      graph: input.graph,
      logicalPageId: input.logicalPageId,
      authorization,
      placementBinding,
      operations: input.operations,
    });
  } catch (cause) {
    throw commitContractError(cause);
  }
}

export function hashCandidateCommitPlacementState(
  input: ObserveCandidateCommitPlacementStateInput,
): string {
  const state = observeCandidateCommitPlacementState(input);
  return hashCanonicalJsonValue({
    domain: PLACEMENT_STATE_DOMAIN,
    value: state,
  });
}
