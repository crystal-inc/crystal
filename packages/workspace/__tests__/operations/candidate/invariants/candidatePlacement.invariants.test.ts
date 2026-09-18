import { DEFAULT_FLEX_LAYOUT } from "@repo/engine/layout";
import { createTestNode as createNode } from "@repo/engine/testing";
import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from "@repo/engine/serialization";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import type { WorkspacePage } from "../../../../src/doc/WorkspacePage";
import * as candidatePublicApi from "../../../../src/operations/candidate";
import {
  applyCandidateOperations,
  assertCandidatePlacementTarget,
  bindCandidatePlacement,
  CANDIDATE_OPERATION_KINDS,
  CandidatePlacementContractError,
  createCandidatePlacementAuthorization,
  deriveCandidatePlacementOperations,
  guardFromCandidatePlacementBinding,
  hashCandidateOperations,
  hashCandidatePlacementAuthorizationPayload,
  hashCandidatePlacementBinding,
  hashCandidatePlacementOperations,
  hashCandidateRootSubtree,
  hashPlacementPageRoots,
  hashPlacementParentRecord,
  hashPlacementSiblingOrder,
  MAX_CANDIDATE_PLACEMENT_COORDINATE,
  MAX_CANDIDATE_PLACEMENT_GAP,
  MAX_CANDIDATE_PLACEMENT_ROOTS,
  parseCandidateOperationsArtifact,
  parseCandidatePlacementAuthorization,
  parseCandidatePlacementBinding,
  parseCandidatePlacementGuard,
  parseDesignProgramSourceMap,
  type ApplyCandidateOperationsInput,
  type CandidateAuthorityV1,
  type CandidateOperation,
  type CandidatePlacementAuthorizationV1,
  type CandidatePlacementFailureCode,
  type CandidatePlacementRootBindingV1,
  type PlaceCandidateRootOperation,
} from "../../../../src/operations/candidate";
import { WorkspaceTesting } from "../../../../src/testing";
import { candidateNode, EMPTY_CONTEXT } from "../_fixtures";

const TOP_LEVEL_SEED = 84_103_169;
const CHILD_SLOT_SEED = 84_103_170;
const MUTATION_SEED = 84_103_171;
const PROPERTY_RUNS = 300;
const DIFFERENT_HASH_A = `sha256:${"a".repeat(64)}`;
const DIFFERENT_HASH_B = `sha256:${"b".repeat(64)}`;

const TOP_LEVEL_RELATIONS = [
  "right-of",
  "below",
  "at-host-origin",
] as const;
const CHILD_RELATIONS = ["before", "after", "append"] as const;
const LAYOUT_KINDS = [
  "horizontal-auto",
  "vertical-auto",
  "overlay",
] as const;

type TopLevelRelation = (typeof TOP_LEVEL_RELATIONS)[number];
type ChildRelation = (typeof CHILD_RELATIONS)[number];
type LayoutKind = (typeof LAYOUT_KINDS)[number];

interface RootDimensions {
  readonly width: number;
  readonly height: number;
}

interface LegalTopLevelCase {
  readonly relation: TopLevelRelation;
  readonly roots: readonly RootDimensions[];
  readonly gap: number;
  readonly hostOrigin: { readonly x: number; readonly y: number };
  readonly anchor: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly extraExistingRoots: number;
}

interface LegalChildSlotCase {
  readonly layoutKind: LayoutKind;
  readonly relation: ChildRelation;
  readonly roots: readonly RootDimensions[];
  readonly siblingCount: number;
  readonly anchorIndex: number;
}

type InsertNodeOperation = Extract<CandidateOperation, { kind: "insertNode" }>;
type CandidatePlaceAuthority = Extract<
  CandidateAuthorityV1,
  { mode: "candidate-place" }
>;
type Workspace = Awaited<ReturnType<typeof WorkspaceTesting.open>>;

interface TopLevelPlacementFixture {
  readonly workspace: Workspace;
  readonly page: WorkspacePage;
  readonly prefix: readonly InsertNodeOperation[];
  readonly authorization: CandidatePlacementAuthorizationV1;
  readonly bindings: readonly CandidatePlacementRootBindingV1[];
  readonly deriveInput: Parameters<
    typeof deriveCandidatePlacementOperations
  >[0];
}

interface ChildPlacementFixture {
  readonly workspace: Workspace;
  readonly page: WorkspacePage;
  readonly parentId: string;
  readonly beforeChildIds: readonly string[];
  readonly existingChildIds: readonly string[];
  readonly applyInput: ApplyCandidateOperationsInput;
}

interface PlacementApplyFixture {
  readonly workspace: Workspace;
  readonly page: WorkspacePage;
  readonly parentId: string | null;
  readonly existingChildIds: readonly string[];
  readonly operations: readonly CandidateOperation[];
  readonly authority: CandidatePlaceAuthority;
  readonly logicalPageId: string;
}

const rootDimensionsArb = fc.record({
  width: fc.integer({ min: 1, max: 4_096 }),
  height: fc.integer({ min: 1, max: 4_096 }),
});

const legalTopLevelCaseArb: fc.Arbitrary<LegalTopLevelCase> = fc.record({
  relation: fc.constantFrom(...TOP_LEVEL_RELATIONS),
  roots: fc.array(rootDimensionsArb, { minLength: 1, maxLength: 8 }),
  gap: fc.integer({ min: 0, max: 512 }),
  hostOrigin: fc.record({
    x: fc.integer({ min: -100_000, max: 100_000 }),
    y: fc.integer({ min: -100_000, max: 100_000 }),
  }),
  anchor: fc.record({
    x: fc.integer({ min: -100_000, max: 100_000 }),
    y: fc.integer({ min: -100_000, max: 100_000 }),
    width: fc.integer({ min: 1, max: 4_096 }),
    height: fc.integer({ min: 1, max: 4_096 }),
  }),
  extraExistingRoots: fc.integer({ min: 0, max: 8 }),
});

const childRelationArb = fc.oneof(
  fc.record({
    relation: fc.constant("append" as const),
    siblingCount: fc.integer({ min: 0, max: 32 }),
    anchorIndex: fc.constant(0),
  }),
  fc.integer({ min: 1, max: 32 }).chain((siblingCount) =>
    fc.record({
      relation: fc.constantFrom("before" as const, "after" as const),
      siblingCount: fc.constant(siblingCount),
      anchorIndex: fc.integer({ min: 0, max: siblingCount - 1 }),
    }),
  ),
);

const legalChildSlotCaseArb: fc.Arbitrary<LegalChildSlotCase> = fc
  .record({
    layoutKind: fc.constantFrom(...LAYOUT_KINDS),
    slot: childRelationArb,
    roots: fc.array(rootDimensionsArb, { minLength: 1, maxLength: 8 }),
  })
  .map(({ layoutKind, slot, roots }) => ({
    layoutKind,
    relation: slot.relation,
    siblingCount: slot.siblingCount,
    anchorIndex: slot.anchorIndex,
    roots,
  }));

function topLevelExample(relation: TopLevelRelation): LegalTopLevelCase {
  return {
    relation,
    roots: [
      { width: 80, height: 40 },
      { width: 120, height: 55 },
    ],
    gap: 16,
    hostOrigin: { x: -25, y: 45 },
    anchor: { x: 30, y: 60, width: 150, height: 90 },
    extraExistingRoots: 2,
  };
}

function childSlotExample(
  layoutKind: LayoutKind,
  relation: ChildRelation,
): LegalChildSlotCase {
  return {
    layoutKind,
    relation,
    roots: [
      { width: 70, height: 35 },
      { width: 90, height: 45 },
    ],
    siblingCount: 3,
    anchorIndex: 1,
  };
}

function propertyContext(seed: number, testCase: unknown, detail?: string): string {
  return `seed=${seed}; case=${JSON.stringify(testCase)}${detail ? `; ${detail}` : ""}`;
}

function candidateInsert(
  id: string,
  dimensions: RootDimensions,
): InsertNodeOperation {
  const node = candidateNode(id, "frame", null);
  return {
    kind: "insertNode",
    node: {
      ...node,
      components: {
        ...node.components,
        transform: {
          x: 0,
          y: 0,
          width: dimensions.width,
          height: dimensions.height,
          rotation: 0,
        },
      },
    },
  };
}

function candidatePrefix(
  roots: readonly RootDimensions[],
): readonly InsertNodeOperation[] {
  return roots.map((dimensions, index) =>
    candidateInsert(`candidate-${index}`, dimensions),
  );
}

function expectApplySuccess(
  result: Awaited<ReturnType<typeof applyCandidateOperations>>,
  context: string,
): asserts result is Extract<typeof result, { ok: true }> {
  expect(result.ok, context).toBe(true);
  if (!result.ok) throw new Error(`${context}; ${result.diagnostics[0]?.message}`);
}

function rootBindings(
  page: WorkspacePage,
  rootIds: readonly string[],
): readonly CandidatePlacementRootBindingV1[] {
  return rootIds.map((candidateRootNodeId, ordinal) => ({
    candidateRootNodeId,
    ordinal,
    expectedRootHash: hashCandidateRootSubtree(
      page.sceneGraph,
      candidateRootNodeId,
    ),
  }));
}

function placementAuthority(
  authorization: CandidatePlacementAuthorizationV1,
  bindings: readonly CandidatePlacementRootBindingV1[],
  operations: readonly PlaceCandidateRootOperation[],
): CandidatePlaceAuthority {
  return {
    mode: "candidate-place",
    authorization,
    guard: {
      authorizationHash: authorization.authorizationHash,
      rootBindings: bindings,
      placementOperationHash: hashCandidatePlacementOperations(operations),
    },
  };
}

function addTopLevelTarget(
  page: WorkspacePage,
  testCase: LegalTopLevelCase,
): string | null {
  const anchorId = testCase.relation === "at-host-origin" ? null : "anchor";
  if (anchorId !== null) {
    const anchor = createNode("frame");
    anchor.id = anchorId;
    anchor.components.transform = {
      ...testCase.anchor,
      rotation: 0,
    };
    page.sceneGraph.addNode(anchor);
  }
  for (let index = 0; index < testCase.extraExistingRoots; index += 1) {
    const existing = createNode("rect");
    existing.id = `existing-root-${index}`;
    existing.components.transform = {
      x: index * 10,
      y: index * -10,
      width: 10 + index,
      height: 20 + index,
      rotation: 0,
    };
    page.sceneGraph.addNode(existing);
  }
  return anchorId;
}

function layoutMode(
  layoutKind: LayoutKind,
): "horizontal" | "vertical" | null {
  if (layoutKind === "horizontal-auto") return "horizontal";
  if (layoutKind === "vertical-auto") return "vertical";
  return null;
}

function addChildTarget(
  page: WorkspacePage,
  testCase: LegalChildSlotCase,
): { readonly parentId: string; readonly childIds: readonly string[] } {
  const parent = createNode("frame");
  parent.id = "parent";
  const mode = layoutMode(testCase.layoutKind);
  if (mode !== null) {
    parent.components.children = {
      flexLayout: { ...DEFAULT_FLEX_LAYOUT, direction: mode },
    };
  }
  page.sceneGraph.addNode(parent);

  const childIds: string[] = [];
  for (let index = 0; index < testCase.siblingCount; index += 1) {
    const child = createNode("rect");
    child.id = `existing-child-${index}`;
    page.sceneGraph.addNode(child, parent.id);
    childIds.push(child.id);
  }
  return { parentId: parent.id, childIds };
}

async function materializeTopLevelPlacementCase(
  testCase: LegalTopLevelCase,
): Promise<TopLevelPlacementFixture> {
  const workspace = await WorkspaceTesting.open({
    workspaceId: `p4a-top-${crypto.randomUUID()}`,
  });
  try {
    const page = workspace.getPages()[0]!;
    const anchorRootId = addTopLevelTarget(page, testCase);
    const authorization = createCandidatePlacementAuthorization({
      authorizationId: "property-top-level",
      sourceSnapshotHash: EMPTY_CONTEXT.snapshotHash,
      scope: "extend-screen",
      maxCreatedRoots: testCase.roots.length,
      page,
      target: {
        kind: "top-level-canvas",
        anchorRootId,
        relation: testCase.relation,
        hostOrigin: testCase.hostOrigin,
        gap: testCase.gap,
      },
    });
    const prefix = candidatePrefix(testCase.roots);
    const creation = await applyCandidateOperations({
      workspace,
      page,
      operations: prefix,
      resources: EMPTY_CONTEXT,
    });
    expectApplySuccess(
      creation,
      propertyContext(TOP_LEVEL_SEED, testCase, "creation prefix"),
    );
    const bindings = rootBindings(page, creation.rootIds);
    return {
      workspace,
      page,
      prefix,
      authorization,
      bindings,
      deriveInput: {
        graph: page.sceneGraph,
        logicalPageId: page.id,
        authorization,
        rootBindings: bindings,
      },
    };
  } catch (cause) {
    await workspace.destroy();
    throw cause;
  }
}

async function materializeChildPlacementCase(
  testCase: LegalChildSlotCase,
): Promise<ChildPlacementFixture> {
  const workspace = await WorkspaceTesting.open({
    workspaceId: `p4a-child-${crypto.randomUUID()}`,
  });
  try {
    const page = workspace.getPages()[0]!;
    const { parentId, childIds } = addChildTarget(page, testCase);
    const anchorChildId =
      testCase.relation === "append"
        ? null
        : childIds[testCase.anchorIndex]!;
    const authorization = createCandidatePlacementAuthorization({
      authorizationId: "property-child-slot",
      sourceSnapshotHash: EMPTY_CONTEXT.snapshotHash,
      scope: "extend-section",
      maxCreatedRoots: testCase.roots.length,
      page,
      target: {
        kind: "child-slot",
        parentId,
        anchorChildId,
        relation: testCase.relation,
      },
    });
    const prefix = candidatePrefix(testCase.roots);
    const creation = await applyCandidateOperations({
      workspace,
      page,
      operations: prefix,
      resources: EMPTY_CONTEXT,
    });
    expectApplySuccess(
      creation,
      propertyContext(CHILD_SLOT_SEED, testCase, "binding replay"),
    );
    const bindings = rootBindings(page, creation.rootIds);
    const placements = deriveCandidatePlacementOperations({
      graph: page.sceneGraph,
      logicalPageId: page.id,
      authorization,
      rootBindings: bindings,
    });
    await workspace.undo.undoAsync();
    workspace.undo.clear();
    expect(
      page.sceneGraph.getChildIds(parentId),
      propertyContext(CHILD_SLOT_SEED, testCase, "prefix undo"),
    ).toEqual(childIds);

    return {
      workspace,
      page,
      parentId,
      beforeChildIds: childIds,
      existingChildIds: childIds,
      applyInput: {
        workspace,
        page,
        operations: [...prefix, ...placements],
        resources: EMPTY_CONTEXT,
        logicalPageId: page.id,
        authority: placementAuthority(authorization, bindings, placements),
      },
    };
  } catch (cause) {
    await workspace.destroy();
    throw cause;
  }
}

function nonOverlappingAlongAuthorizedAxis(
  operations: readonly PlaceCandidateRootOperation[],
  testCase: LegalTopLevelCase,
): boolean {
  if (operations.length !== testCase.roots.length) return false;
  let expected =
    testCase.relation === "right-of"
      ? {
          x: testCase.anchor.x + testCase.anchor.width + testCase.gap,
          y: testCase.anchor.y,
        }
      : testCase.relation === "below"
        ? {
            x: testCase.anchor.x,
            y: testCase.anchor.y + testCase.anchor.height + testCase.gap,
          }
        : testCase.hostOrigin;
  const existingRootCount =
    testCase.extraExistingRoots +
    (testCase.relation === "at-host-origin" ? 0 : 1);

  for (const [ordinal, operation] of operations.entries()) {
    const dimensions = testCase.roots[ordinal]!;
    if (
      operation.nodeId !== `candidate-${ordinal}` ||
      operation.parentId !== null ||
      operation.index !== existingRootCount + ordinal ||
      operation.position === null ||
      !Number.isFinite(operation.position.x) ||
      !Number.isFinite(operation.position.y) ||
      operation.position.x !== expected.x ||
      operation.position.y !== expected.y
    ) {
      return false;
    }
    expected =
      testCase.relation === "below"
        ? {
            x: expected.x,
            y: expected.y + dimensions.height + testCase.gap,
          }
        : {
            x: expected.x + dimensions.width + testCase.gap,
            y: expected.y,
          };
  }
  return true;
}

function relativeExistingSiblingPairs(
  childIds: readonly string[],
  existingChildIds: readonly string[] = childIds,
): readonly string[] {
  const existing = new Set(existingChildIds);
  const ordered = childIds.filter((id) => existing.has(id));
  const pairs: string[] = [];
  for (let left = 0; left < ordered.length; left += 1) {
    for (let right = left + 1; right < ordered.length; right += 1) {
      pairs.push(`${ordered[left]} -> ${ordered[right]}`);
    }
  }
  return pairs;
}

async function materializeTopLevelApplyCase(
  testCase: LegalTopLevelCase,
): Promise<PlacementApplyFixture> {
  const fixture = await materializeTopLevelPlacementCase(testCase);
  try {
    const placements = deriveCandidatePlacementOperations(fixture.deriveInput);
    await fixture.workspace.undo.undoAsync();
    fixture.workspace.undo.clear();
    return {
      workspace: fixture.workspace,
      page: fixture.page,
      parentId: null,
      existingChildIds: fixture.page.sceneGraph.getRootIds(),
      operations: [...fixture.prefix, ...placements],
      authority: placementAuthority(
        fixture.authorization,
        fixture.bindings,
        placements,
      ),
      logicalPageId: fixture.page.id,
    };
  } catch (cause) {
    await fixture.workspace.destroy();
    throw cause;
  }
}

async function materializeChildApplyCase(
  testCase: LegalChildSlotCase,
): Promise<PlacementApplyFixture> {
  const fixture = await materializeChildPlacementCase(testCase);
  return {
    workspace: fixture.workspace,
    page: fixture.page,
    parentId: fixture.parentId,
    existingChildIds: fixture.existingChildIds,
    operations: fixture.applyInput.operations as readonly CandidateOperation[],
    authority: fixture.applyInput.authority as CandidatePlaceAuthority,
    logicalPageId: fixture.page.id,
  };
}

const MUTATIONS = [
  "authorization-hash",
  "root-id",
  "ordinal",
  "root-hash",
  "root-bindings-order",
  "parent",
  "index",
  "x",
  "y",
  "placement-operations-order",
  "sibling-order",
  "placement-operation-hash",
] as const;
type MutationKind = (typeof MUTATIONS)[number];

interface MutationCase {
  readonly mutation: MutationKind;
  readonly topLevel: LegalTopLevelCase;
  readonly childSlot: LegalChildSlotCase;
}

const mutationCaseArb: fc.Arbitrary<MutationCase> = fc.record({
  mutation: fc.constantFrom(...MUTATIONS),
  topLevel: fc.record({
    relation: fc.constantFrom(...TOP_LEVEL_RELATIONS),
    roots: fc.array(rootDimensionsArb, { minLength: 2, maxLength: 4 }),
    gap: fc.integer({ min: 0, max: 512 }),
    hostOrigin: fc.record({
      x: fc.integer({ min: -100_000, max: 100_000 }),
      y: fc.integer({ min: -100_000, max: 100_000 }),
    }),
    anchor: fc.record({
      x: fc.integer({ min: -100_000, max: 100_000 }),
      y: fc.integer({ min: -100_000, max: 100_000 }),
      width: fc.integer({ min: 1, max: 4_096 }),
      height: fc.integer({ min: 1, max: 4_096 }),
    }),
    extraExistingRoots: fc.integer({ min: 0, max: 8 }),
  }),
  childSlot: fc
    .record({
      layoutKind: fc.constantFrom(...LAYOUT_KINDS),
      relation: fc.constantFrom(...CHILD_RELATIONS),
      roots: fc.array(rootDimensionsArb, { minLength: 2, maxLength: 4 }),
      siblingCount: fc.integer({ min: 2, max: 8 }),
    })
    .chain(({ layoutKind, relation, roots, siblingCount }) =>
      fc.record({
        layoutKind: fc.constant(layoutKind),
        relation: fc.constant(relation),
        roots: fc.constant(roots),
        siblingCount: fc.constant(siblingCount),
        anchorIndex: fc.integer({ min: 0, max: siblingCount - 1 }),
      }),
    ),
});

function mutationExample(mutation: MutationKind): MutationCase {
  return {
    mutation,
    topLevel: topLevelExample("right-of"),
    childSlot: childSlotExample("horizontal-auto", "after"),
  };
}

function replaceGuardBindings(
  authority: CandidatePlaceAuthority,
  rootBindings: readonly CandidatePlacementRootBindingV1[],
): CandidatePlaceAuthority {
  return {
    ...authority,
    guard: { ...authority.guard, rootBindings },
  };
}

function mutatePlacementTuple(
  fixture: PlacementApplyFixture,
  mutation: MutationKind,
): {
  readonly operations: readonly CandidateOperation[];
  readonly authority: unknown;
} {
  const authority = structuredClone(fixture.authority);
  const operations = structuredClone(
    fixture.operations,
  ) as CandidateOperation[];
  const placementStart = operations.findIndex(
    ({ kind }) => kind === "placeCandidateRoot",
  );
  const firstPlacement = operations[
    placementStart
  ] as PlaceCandidateRootOperation;

  switch (mutation) {
    case "authorization-hash":
      return {
        operations,
        authority: {
          ...authority,
          authorization: {
            ...authority.authorization,
            authorizationHash: DIFFERENT_HASH_A,
          },
        },
      };
    case "root-id": {
      const [first, ...rest] = authority.guard.rootBindings;
      return {
        operations,
        authority: replaceGuardBindings(authority, [
          { ...first!, candidateRootNodeId: "tampered-root" },
          ...rest,
        ]),
      };
    }
    case "ordinal": {
      const [first, ...rest] = authority.guard.rootBindings;
      return {
        operations,
        authority: replaceGuardBindings(authority, [
          { ...first!, ordinal: first!.ordinal + 1 },
          ...rest,
        ]),
      };
    }
    case "root-hash": {
      const [first, ...rest] = authority.guard.rootBindings;
      return {
        operations,
        authority: replaceGuardBindings(authority, [
          { ...first!, expectedRootHash: DIFFERENT_HASH_B },
          ...rest,
        ]),
      };
    }
    case "root-bindings-order":
      return {
        operations,
        authority: replaceGuardBindings(authority, [
          authority.guard.rootBindings[1]!,
          authority.guard.rootBindings[0]!,
          ...authority.guard.rootBindings.slice(2),
        ]),
      };
    case "parent":
      operations[placementStart] = {
        ...firstPlacement,
        parentId: "tampered-parent",
      };
      return { operations, authority };
    case "index":
      operations[placementStart] = {
        ...firstPlacement,
        index: firstPlacement.index + 1,
      };
      return { operations, authority };
    case "x":
      operations[placementStart] = {
        ...firstPlacement,
        position: {
          ...firstPlacement.position!,
          x: firstPlacement.position!.x + 1,
        },
      };
      return { operations, authority };
    case "y":
      operations[placementStart] = {
        ...firstPlacement,
        position: {
          ...firstPlacement.position!,
          y: firstPlacement.position!.y + 1,
        },
      };
      return { operations, authority };
    case "placement-operations-order":
      operations.splice(
        placementStart,
        2,
        operations[placementStart + 1]!,
        operations[placementStart]!,
      );
      return { operations, authority };
    case "sibling-order":
      return { operations, authority };
    case "placement-operation-hash":
      return {
        operations,
        authority: {
          ...authority,
          guard: {
            ...authority.guard,
            placementOperationHash: DIFFERENT_HASH_A,
          },
        },
      };
  }
}

function workspaceBytes(workspace: Workspace): {
  readonly stateVector: Uint8Array;
  readonly update: Uint8Array;
} {
  return {
    stateVector: Y.encodeStateVector(workspace.ydoc),
    update: Y.encodeStateAsUpdate(workspace.ydoc),
  };
}

const P4A_RUNTIME_EXPORTS = [
  "MAX_CANDIDATE_PLACEMENT_COORDINATE",
  "MAX_CANDIDATE_PLACEMENT_GAP",
  "MAX_CANDIDATE_PLACEMENT_ROOTS",
  "CandidatePlacementContractError",
  "assertCandidatePlacementTarget",
  "bindCandidatePlacement",
  "createCandidatePlacementAuthorization",
  "deriveCandidatePlacementOperations",
  "guardFromCandidatePlacementBinding",
  "hashCandidateOperations",
  "hashCandidatePlacementAuthorizationPayload",
  "hashCandidatePlacementBinding",
  "hashCandidatePlacementOperations",
  "hashCandidateRootSubtree",
  "hashPlacementPageRoots",
  "hashPlacementParentRecord",
  "hashPlacementSiblingOrder",
  "parseCandidateOperationsArtifact",
  "parseCandidatePlacementAuthorization",
  "parseCandidatePlacementBinding",
  "parseCandidatePlacementGuard",
  "parseDesignProgramSourceMap",
] as const;

describe("candidate placement architecture", () => {
  it("exports the exact P4a runtime surface and keeps executor internals private", () => {
    const publicValues = {
      MAX_CANDIDATE_PLACEMENT_COORDINATE,
      MAX_CANDIDATE_PLACEMENT_GAP,
      MAX_CANDIDATE_PLACEMENT_ROOTS,
      CandidatePlacementContractError,
      assertCandidatePlacementTarget,
      bindCandidatePlacement,
      createCandidatePlacementAuthorization,
      deriveCandidatePlacementOperations,
      guardFromCandidatePlacementBinding,
      hashCandidateOperations,
      hashCandidatePlacementAuthorizationPayload,
      hashCandidatePlacementBinding,
      hashCandidatePlacementOperations,
      hashCandidateRootSubtree,
      hashPlacementPageRoots,
      hashPlacementParentRecord,
      hashPlacementSiblingOrder,
      parseCandidateOperationsArtifact,
      parseCandidatePlacementAuthorization,
      parseCandidatePlacementBinding,
      parseCandidatePlacementGuard,
      parseDesignProgramSourceMap,
    };
    expect(Object.keys(publicValues).sort()).toEqual(
      [...P4A_RUNTIME_EXPORTS].sort(),
    );
    for (const name of P4A_RUNTIME_EXPORTS) {
      expect(candidatePublicApi[name], `${name} must be publicly exported`).not.toBeUndefined();
      expect(candidatePublicApi[name], name).toBe(publicValues[name]);
    }
    expect(candidatePublicApi).not.toHaveProperty("assertCandidatePlacementPlan");
    expect(candidatePublicApi).not.toHaveProperty(
      "assertAndApplyCandidateRootPlacement",
    );
    expect(candidatePublicApi).not.toHaveProperty("CandidatePlacementError");
    expect(CANDIDATE_OPERATION_KINDS).toHaveLength(17);

    const failureCode: CandidatePlacementFailureCode =
      "placement-authority-violation";
    expect(failureCode).toBe("placement-authority-violation");
  });
});

describe("candidate placement properties", () => {
  it("independently derives deterministic, non-overlapping top-level placement for every relation", async () => {
    const covered = new Set<TopLevelRelation>();
    await fc.assert(
      fc.asyncProperty(legalTopLevelCaseArb, async (testCase) => {
        covered.add(testCase.relation);
        const firstFixture = await materializeTopLevelPlacementCase(testCase);
        let secondFixture: TopLevelPlacementFixture | undefined;
        try {
          secondFixture = await materializeTopLevelPlacementCase(testCase);
          const first = deriveCandidatePlacementOperations(
            firstFixture.deriveInput,
          );
          const second = deriveCandidatePlacementOperations(
            secondFixture.deriveInput,
          );
          const context = propertyContext(TOP_LEVEL_SEED, testCase);
          expect(second, context).toEqual(first);
          expect(
            nonOverlappingAlongAuthorizedAxis(first, testCase),
            context,
          ).toBe(true);
        } finally {
          await Promise.all([
            firstFixture.workspace.destroy(),
            secondFixture?.workspace.destroy(),
          ]);
        }
      }),
      {
        seed: TOP_LEVEL_SEED,
        numRuns: PROPERTY_RUNS,
        examples: TOP_LEVEL_RELATIONS.map((relation) => [
          topLevelExample(relation),
        ]),
      },
    );
    expect([...covered].sort()).toEqual([...TOP_LEVEL_RELATIONS].sort());
  }, 30_000);

  it("preserves every existing sibling pair across all layouts and relations", async () => {
    const covered = new Set<string>();
    await fc.assert(
      fc.asyncProperty(legalChildSlotCaseArb, async (testCase) => {
        covered.add(`${testCase.layoutKind}:${testCase.relation}`);
        const fixture = await materializeChildPlacementCase(testCase);
        try {
          const beforePairs = relativeExistingSiblingPairs(
            fixture.beforeChildIds,
          );
          const result = await applyCandidateOperations(fixture.applyInput);
          const context = propertyContext(CHILD_SLOT_SEED, testCase);
          expect(result.ok, context).toBe(true);
          expect(
            relativeExistingSiblingPairs(
              fixture.page.sceneGraph.getChildIds(fixture.parentId),
              fixture.existingChildIds,
            ),
            context,
          ).toEqual(beforePairs);
        } finally {
          await fixture.workspace.destroy();
        }
      }),
      {
        seed: CHILD_SLOT_SEED,
        numRuns: PROPERTY_RUNS,
        examples: LAYOUT_KINDS.flatMap((layoutKind) =>
          CHILD_RELATIONS.map((relation) => [
            childSlotExample(layoutKind, relation),
          ]),
        ),
      },
    );
    expect([...covered].sort()).toEqual(
      LAYOUT_KINDS.flatMap((layout) =>
        CHILD_RELATIONS.map((relation) => `${layout}:${relation}`),
      ).sort(),
    );
  }, 30_000);

  it("rejects every bound scalar or array mutation with exact zero writes", async () => {
    const covered = new Set<MutationKind>();
    await fc.assert(
      fc.asyncProperty(mutationCaseArb, async (testCase) => {
        covered.add(testCase.mutation);
        const fixture =
          testCase.mutation === "sibling-order"
            ? await materializeChildApplyCase(testCase.childSlot)
            : await materializeTopLevelApplyCase(testCase.topLevel);
        try {
          if (testCase.mutation === "sibling-order") {
            fixture.page.sceneGraph.reorderChildren(
              fixture.parentId!,
              [...fixture.existingChildIds].reverse(),
            );
          }
          const mutated = mutatePlacementTuple(fixture, testCase.mutation);
          const before = workspaceBytes(fixture.workspace);
          const beforeUndoDepth = fixture.workspace.undo.undoStackLength;
          const beforeSnapshotHash = hashNativeSceneSnapshot(
            encodeNativeSceneSnapshot(
              fixture.page.sceneGraph,
              fixture.page.sceneGraph.getRootIds(),
            ),
          );
          const result = await applyCandidateOperations({
            workspace: fixture.workspace,
            page: fixture.page,
            operations: mutated.operations,
            resources: EMPTY_CONTEXT,
            logicalPageId: fixture.logicalPageId,
            authority: mutated.authority,
          });
          const context = propertyContext(
            MUTATION_SEED,
            testCase,
            `mutation=${testCase.mutation}`,
          );
          expect(result.ok, context).toBe(false);
          expect(workspaceBytes(fixture.workspace), context).toEqual(before);
          expect(fixture.workspace.undo.undoStackLength, context).toBe(
            beforeUndoDepth,
          );
          expect(
            hashNativeSceneSnapshot(
              encodeNativeSceneSnapshot(
                fixture.page.sceneGraph,
                fixture.page.sceneGraph.getRootIds(),
              ),
            ),
            context,
          ).toBe(beforeSnapshotHash);
        } finally {
          await fixture.workspace.destroy();
        }
      }),
      {
        seed: MUTATION_SEED,
        numRuns: PROPERTY_RUNS,
        examples: MUTATIONS.map((mutation) => [mutationExample(mutation)]),
      },
    );
    expect([...covered].sort()).toEqual([...MUTATIONS].sort());
  }, 30_000);
});
