import { getNodeWorldBounds } from "@repo/engine/geometry";
import {
  canAcceptChildInGraph,
  canParentAcceptAnyChild,
} from "@repo/engine/nodes";
import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from "@repo/engine/serialization";
import type { SceneGraphLike } from "@repo/engine/scene";
import type { CandidateAuthorityV1 } from "./candidateAuthority";
import {
  MAX_CANDIDATE_PLACEMENT_COORDINATE,
  type CandidatePlacementAuthorizationV1,
  type CandidatePlacementRootBindingV1,
  type PlaceCandidateRootOperation,
} from "./candidatePlacementContracts";
import {
  hashCandidatePlacementOperations,
  hashPlacementPageRoots,
  hashPlacementParentRecord,
  hashPlacementSiblingOrder,
} from "./candidatePlacementFingerprints";

export type CandidatePlacementFailureCode =
  | "invalid-placement-contract"
  | "stale-placement-target"
  | "invalid-root-binding"
  | "placement-authority-violation"
  | "placement-replay-mismatch";

export class CandidatePlacementError extends Error {
  readonly code: CandidatePlacementFailureCode;
  readonly operationIndex: number | null;

  constructor(
    code: CandidatePlacementFailureCode,
    message: string,
    operationIndex: number | null = null,
  ) {
    super(message);
    this.name = "CandidatePlacementError";
    this.code = code;
    this.operationIndex = operationIndex;
  }
}

type CandidatePlaceAuthority = Extract<
  CandidateAuthorityV1,
  { mode: "candidate-place" }
>;

function fail(
  code: CandidatePlacementFailureCode,
  message: string,
  operationIndex: number | null = null,
): never {
  throw new CandidatePlacementError(code, message, operationIndex);
}

function layoutKind(
  parent: NonNullable<ReturnType<SceneGraphLike["getNode"]>>,
): "horizontal-auto" | "vertical-auto" | "overlay" {
  const direction = parent.components.children?.flexLayout?.direction;
  if (direction === "horizontal") return "horizontal-auto";
  if (direction === "vertical") return "vertical-auto";
  return "overlay";
}

function samePosition(
  left: PlaceCandidateRootOperation["position"],
  right: PlaceCandidateRootOperation["position"],
): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.x === right.x &&
      left.y === right.y)
  );
}

function sameOperation(
  left: PlaceCandidateRootOperation,
  right: PlaceCandidateRootOperation,
): boolean {
  return (
    left.kind === right.kind &&
    left.nodeId === right.nodeId &&
    left.parentId === right.parentId &&
    left.index === right.index &&
    samePosition(left.position, right.position)
  );
}

function assertFinitePosition(position: { x: number; y: number }): void {
  if (
    !Number.isFinite(position.x) ||
    !Number.isFinite(position.y) ||
    Math.abs(position.x) > MAX_CANDIDATE_PLACEMENT_COORDINATE ||
    Math.abs(position.y) > MAX_CANDIDATE_PLACEMENT_COORDINATE
  ) {
    fail(
      "invalid-placement-contract",
      "Derived candidate placement position is not a finite in-range coordinate",
    );
  }
}

function assertRootBindings(
  authorization: CandidatePlacementAuthorizationV1,
  rootBindings: readonly CandidatePlacementRootBindingV1[],
): void {
  if (
    rootBindings.length === 0 ||
    rootBindings.length > authorization.maxCreatedRoots
  ) {
    fail(
      "invalid-root-binding",
      "Candidate placement root count is empty or exceeds the authorized maximum",
    );
  }
  const ids = new Set<string>();
  rootBindings.forEach((binding, ordinal) => {
    if (binding.ordinal !== ordinal) {
      fail(
        "invalid-root-binding",
        "Candidate placement root ordinals must be contiguous and ordered from zero",
      );
    }
    if (ids.has(binding.candidateRootNodeId)) {
      fail(
        "invalid-root-binding",
        `Candidate placement binds root "${binding.candidateRootNodeId}" more than once`,
      );
    }
    ids.add(binding.candidateRootNodeId);
  });
}

function assertTopLevelTarget(
  graph: SceneGraphLike,
  logicalPageId: string,
  authorization: CandidatePlacementAuthorizationV1,
  rootIds: readonly string[],
): void {
  const target = authorization.target;
  if (target.kind !== "top-level-canvas") return;
  if (logicalPageId !== target.pageId) {
    fail(
      "stale-placement-target",
      `Logical page "${logicalPageId}" does not match authorized page "${target.pageId}"`,
    );
  }
  if (
    hashPlacementPageRoots(logicalPageId, rootIds) !==
    target.expectedPageRootsHash
  ) {
    fail(
      "stale-placement-target",
      "Current page roots do not match the authorized placement target",
    );
  }
  const anchorRequired =
    target.relation === "right-of" || target.relation === "below";
  if (anchorRequired !== (target.anchorRootId !== null)) {
    fail(
      "invalid-placement-contract",
      "Top-level placement relation has a contradictory anchor",
    );
  }
  if (
    target.anchorRootId !== null &&
    (!rootIds.includes(target.anchorRootId) ||
      graph.getNode(target.anchorRootId) === undefined)
  ) {
    fail(
      "stale-placement-target",
      `Authorized top-level anchor "${target.anchorRootId}" is missing or no longer a page root`,
    );
  }
}

function assertChildTarget(
  graph: SceneGraphLike,
  authorization: CandidatePlacementAuthorizationV1,
  childIds: readonly string[],
): void {
  const target = authorization.target;
  if (target.kind !== "child-slot") return;
  const parent = graph.getNode(target.parentId);
  if (!parent || !canParentAcceptAnyChild(parent)) {
    fail(
      "stale-placement-target",
      `Authorized child-slot parent "${target.parentId}" is missing or no longer accepts children`,
    );
  }
  try {
    if (
      hashPlacementParentRecord(graph, parent.id) !== target.expectedParentHash
    ) {
      fail(
        "stale-placement-target",
        `Authorized child-slot parent "${target.parentId}" has changed`,
      );
    }
  } catch (cause) {
    if (cause instanceof CandidatePlacementError) throw cause;
    fail(
      "stale-placement-target",
      cause instanceof Error ? cause.message : String(cause),
    );
  }
  if (
    hashPlacementSiblingOrder(parent.id, childIds) !==
    target.expectedSiblingOrderHash
  ) {
    fail(
      "stale-placement-target",
      `Direct-child order under "${target.parentId}" has changed`,
    );
  }
  if (layoutKind(parent) !== target.expectedLayoutKind) {
    fail(
      "stale-placement-target",
      `Layout kind under "${target.parentId}" has changed`,
    );
  }
  const anchorRequired =
    target.relation === "before" || target.relation === "after";
  if (anchorRequired !== (target.anchorChildId !== null)) {
    fail(
      "invalid-placement-contract",
      "Child-slot placement relation has a contradictory anchor",
    );
  }
  if (
    target.anchorChildId !== null &&
    !childIds.includes(target.anchorChildId)
  ) {
    fail(
      "stale-placement-target",
      `Authorized child anchor "${target.anchorChildId}" is missing or no longer a direct child`,
    );
  }
}

export function assertCandidatePlacementTarget(input: {
  readonly graph: SceneGraphLike;
  readonly logicalPageId: string;
  readonly authorization: CandidatePlacementAuthorizationV1;
}): void {
  const { graph, logicalPageId, authorization } = input;
  if (authorization.target.kind === "top-level-canvas") {
    assertTopLevelTarget(
      graph,
      logicalPageId,
      authorization,
      graph.getChildIdsLive(null),
    );
    return;
  }
  assertChildTarget(
    graph,
    authorization,
    graph.getChildIdsLive(authorization.target.parentId),
  );
}

function preCandidateTargetState(input: {
  readonly graph: SceneGraphLike;
  readonly logicalPageId: string;
  readonly authorization: CandidatePlacementAuthorizationV1;
  readonly rootBindings: readonly CandidatePlacementRootBindingV1[];
}): readonly string[] {
  const { graph, authorization, rootBindings } = input;
  const boundIds = new Set(
    rootBindings.map(({ candidateRootNodeId }) => candidateRootNodeId),
  );
  const parentId =
    authorization.target.kind === "child-slot"
      ? authorization.target.parentId
      : null;
  const currentIds = graph.getChildIdsLive(parentId);
  const originalIds = currentIds.filter((id) => !boundIds.has(id));
  if (authorization.target.kind === "top-level-canvas") {
    assertTopLevelTarget(
      graph,
      input.logicalPageId,
      authorization,
      originalIds,
    );
  } else {
    assertChildTarget(graph, authorization, originalIds);
  }
  return originalIds;
}

export function deriveCandidatePlacementOperations(input: {
  readonly graph: SceneGraphLike;
  readonly logicalPageId: string;
  readonly authorization: CandidatePlacementAuthorizationV1;
  readonly rootBindings: readonly CandidatePlacementRootBindingV1[];
}): readonly PlaceCandidateRootOperation[] {
  const { graph, authorization, rootBindings } = input;
  assertRootBindings(authorization, rootBindings);
  for (const binding of rootBindings) {
    if (!graph.getNode(binding.candidateRootNodeId)) {
      fail(
        "invalid-root-binding",
        `Bound candidate root "${binding.candidateRootNodeId}" is missing`,
      );
    }
  }
  const originalIds = preCandidateTargetState(input);

  if (authorization.target.kind === "child-slot") {
    const target = authorization.target;
    const anchorIndex =
      target.anchorChildId === null
        ? -1
        : originalIds.indexOf(target.anchorChildId);
    const baseIndex =
      target.relation === "append"
        ? originalIds.length
        : target.relation === "before"
          ? anchorIndex
          : anchorIndex + 1;
    if (baseIndex < 0) {
      fail(
        "stale-placement-target",
        "Authorized direct-child anchor is unavailable for placement derivation",
      );
    }
    return Object.freeze(
      rootBindings.map((binding, ordinal) =>
        Object.freeze({
          kind: "placeCandidateRoot" as const,
          nodeId: binding.candidateRootNodeId,
          parentId: target.parentId,
          index: baseIndex + ordinal,
          position: null,
        }),
      ),
    );
  }

  const target = authorization.target;
  let position = { ...target.hostOrigin };
  if (target.anchorRootId !== null) {
    const bounds = getNodeWorldBounds(graph, target.anchorRootId);
    position =
      target.relation === "right-of"
        ? { x: bounds.x + bounds.width + target.gap, y: bounds.y }
        : { x: bounds.x, y: bounds.y + bounds.height + target.gap };
  }
  assertFinitePosition(position);

  const operations: PlaceCandidateRootOperation[] = [];
  for (const [ordinal, binding] of rootBindings.entries()) {
    const root = graph.getNode(binding.candidateRootNodeId);
    if (!root) {
      fail(
        "invalid-root-binding",
        `Bound candidate root "${binding.candidateRootNodeId}" is missing`,
      );
    }
    const transform = root.components.transform;
    if (
      !Number.isFinite(transform.width) ||
      !Number.isFinite(transform.height)
    ) {
      fail(
        "invalid-root-binding",
        `Bound candidate root "${binding.candidateRootNodeId}" has non-finite dimensions`,
      );
    }
    const currentPosition = Object.freeze({ ...position });
    operations.push(
      Object.freeze({
        kind: "placeCandidateRoot",
        nodeId: binding.candidateRootNodeId,
        parentId: null,
        index: originalIds.length + ordinal,
        position: currentPosition,
      }),
    );
    if (target.relation === "below") {
      position = {
        x: position.x,
        y: position.y + transform.height + target.gap,
      };
    } else {
      position = {
        x: position.x + transform.width + target.gap,
        y: position.y,
      };
    }
    if (ordinal + 1 < rootBindings.length) assertFinitePosition(position);
  }
  return Object.freeze(operations);
}

function hashBoundCandidateSubtree(
  graph: SceneGraphLike,
  nodeId: string,
): string {
  return hashNativeSceneSnapshot(
    encodeNativeSceneSnapshot(
      graph as Parameters<typeof encodeNativeSceneSnapshot>[0],
      [nodeId],
    ),
  );
}

function currentPlacementState(
  graph: SceneGraphLike,
  operation: PlaceCandidateRootOperation,
): { readonly parentId: string | null; readonly index: number } {
  const node = graph.getNode(operation.nodeId);
  if (!node) {
    fail(
      "invalid-root-binding",
      `Bound candidate root "${operation.nodeId}" is missing`,
    );
  }
  const rootIndex = graph.getChildIdsLive(null).indexOf(operation.nodeId);
  if (rootIndex >= 0) return { parentId: null, index: rootIndex };
  const authorizedIndex = graph
    .getChildIdsLive(operation.parentId)
    .indexOf(operation.nodeId);
  if (authorizedIndex >= 0) {
    return { parentId: operation.parentId, index: authorizedIndex };
  }
  return { parentId: node.parentId, index: -1 };
}

function assertRootGuard(input: {
  readonly graph: SceneGraphLike;
  readonly operation: PlaceCandidateRootOperation;
  readonly authority: CandidatePlaceAuthority;
  readonly expectedOrdinal: number;
  readonly derived: readonly PlaceCandidateRootOperation[];
}): void {
  const { graph, operation, authority, expectedOrdinal, derived } = input;
  const binding = authority.guard.rootBindings[expectedOrdinal];
  if (
    !binding ||
    binding.ordinal !== expectedOrdinal ||
    binding.candidateRootNodeId !== operation.nodeId
  ) {
    fail(
      "invalid-root-binding",
      `Placement operation does not match guarded root ordinal ${expectedOrdinal}`,
      expectedOrdinal,
    );
  }
  const expected = derived[expectedOrdinal];
  if (!expected || !sameOperation(operation, expected)) {
    fail(
      "placement-authority-violation",
      `Placement operation at ordinal ${expectedOrdinal} does not equal the deterministic authorized operation`,
      expectedOrdinal,
    );
  }
  const current = currentPlacementState(graph, operation);
  const alreadyExact =
    current.parentId === operation.parentId &&
    current.index === operation.index;
  if (current.parentId !== null && !alreadyExact) {
    fail(
      "placement-authority-violation",
      `Bound candidate root "${operation.nodeId}" is neither detached nor already at its exact authorized slot`,
      expectedOrdinal,
    );
  }
  if (
    hashBoundCandidateSubtree(graph, operation.nodeId) !==
    binding.expectedRootHash
  ) {
    fail(
      "invalid-root-binding",
      `Bound candidate root "${operation.nodeId}" does not match its exact subtree hash`,
      expectedOrdinal,
    );
  }
  if (operation.parentId !== null) {
    const parent = graph.getNode(operation.parentId);
    const child = graph.getNode(operation.nodeId);
    if (!parent || !child || !canAcceptChildInGraph(graph, parent, child)) {
      fail(
        "placement-authority-violation",
        `Authorized parent "${operation.parentId}" cannot accept candidate root "${operation.nodeId}"`,
        expectedOrdinal,
      );
    }
  }
}

export function assertCandidatePlacementPlan(input: {
  readonly graph: SceneGraphLike;
  readonly operations: readonly PlaceCandidateRootOperation[];
  readonly authority: CandidatePlaceAuthority;
}): readonly PlaceCandidateRootOperation[] {
  const { graph, operations, authority } = input;
  const logicalPageId =
    authority.authorization.target.kind === "top-level-canvas"
      ? authority.authorization.target.pageId
      : "child-slot";
  const derived = deriveCandidatePlacementOperations({
    graph,
    logicalPageId,
    authorization: authority.authorization,
    rootBindings: authority.guard.rootBindings,
  });
  if (
    hashCandidatePlacementOperations(operations) !==
    authority.guard.placementOperationHash
  ) {
    fail(
      "placement-authority-violation",
      "Placement operation suffix does not match its guarded hash",
    );
  }
  if (
    operations.length !== derived.length ||
    operations.some(
      (operation, ordinal) => !sameOperation(operation, derived[ordinal]!),
    )
  ) {
    fail(
      "placement-authority-violation",
      "Placement operation suffix does not equal deterministic derivation",
    );
  }
  operations.forEach((operation, expectedOrdinal) =>
    assertRootGuard({
      graph,
      operation,
      authority,
      expectedOrdinal,
      derived,
    }),
  );
  return derived;
}

export function assertAndApplyCandidateRootPlacement(input: {
  readonly graph: SceneGraphLike;
  readonly operation: PlaceCandidateRootOperation;
  readonly authority: CandidatePlaceAuthority;
  readonly expectedOrdinal: number;
}): void {
  const { graph, operation, authority, expectedOrdinal } = input;
  const logicalPageId =
    authority.authorization.target.kind === "top-level-canvas"
      ? authority.authorization.target.pageId
      : "child-slot";
  const derived = deriveCandidatePlacementOperations({
    graph,
    logicalPageId,
    authorization: authority.authorization,
    rootBindings: authority.guard.rootBindings,
  });
  if (
    hashCandidatePlacementOperations(derived) !==
    authority.guard.placementOperationHash
  ) {
    fail(
      "placement-authority-violation",
      "Deterministic placement derivation does not match the guarded suffix hash",
      expectedOrdinal,
    );
  }
  assertRootGuard({ graph, operation, authority, expectedOrdinal, derived });

  const current = currentPlacementState(graph, operation);
  if (
    current.parentId !== operation.parentId ||
    current.index !== operation.index
  ) {
    graph.moveNode(operation.nodeId, operation.parentId, operation.index);
  }
  if (operation.position !== null) {
    const node = graph.getNode(operation.nodeId);
    if (!node) {
      fail(
        "invalid-root-binding",
        `Bound candidate root "${operation.nodeId}" disappeared before its transform update`,
        expectedOrdinal,
      );
    }
    graph.updateComponent(operation.nodeId, "transform", {
      ...node.components.transform,
      x: operation.position.x,
      y: operation.position.y,
    });
  }
}
