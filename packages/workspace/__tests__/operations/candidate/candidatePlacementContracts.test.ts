import { createTestNode as createNode } from "@repo/engine/testing";
import {
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from "@repo/engine/serialization";
import { hashCanonicalJsonValue } from "@repo/shared";
import { describe, expect, it } from "vitest";
import { WorkspaceTesting } from "../../../src/testing";
import {
  CandidatePlacementContractError,
  guardFromCandidatePlacementBinding,
  hashCandidateOperations,
  hashCandidatePlacementAuthorizationPayload,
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
  type CandidatePlacementAuthorizationV1,
  type CandidatePlacementBindingV1,
} from "../../../src/operations/candidate";
import { candidateNode } from "./_fixtures";

const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;

function validAuthorizationPayload(): Omit<
  CandidatePlacementAuthorizationV1,
  "authorizationHash"
> {
  return {
    schemaVersion: 1,
    authorizationId: "authorization-1",
    sourceSnapshotHash: SHA_A,
    scope: "greenfield-screen",
    maxCreatedRoots: 1,
    target: {
      kind: "top-level-canvas",
      pageId: "page-1",
      anchorRootId: null,
      relation: "at-host-origin",
      hostOrigin: { x: 10, y: -20 },
      gap: 0,
      expectedPageRootsHash: SHA_B,
    },
  };
}

function validAuthorization(): CandidatePlacementAuthorizationV1 {
  const payload = validAuthorizationPayload();
  return {
    ...payload,
    authorizationHash: hashCanonicalJsonValue(payload),
  };
}

function rootBinding(candidateRootNodeId: string, ordinal: number) {
  return {
    candidateRootNodeId,
    ordinal,
    expectedRootHash: SHA_A,
  } as const;
}

function rootBindings(count: number) {
  return Array.from({ length: count }, (_, ordinal) =>
    rootBinding(`root-${ordinal}`, ordinal),
  );
}

function validBinding(): CandidatePlacementBindingV1 {
  return {
    schemaVersion: 1,
    candidateId: "candidate-1",
    authorizationHash: validAuthorization().authorizationHash,
    prePlacementSnapshotHash: SHA_A,
    rootBindings: [rootBinding("root-a", 0)],
    placementOperationHash: SHA_B,
    postPlacementSnapshotHash: SHA_A,
  };
}

function captureContractError(
  parse: () => unknown,
  rawCause?: Error,
): CandidatePlacementContractError {
  let caught: unknown;
  try {
    parse();
  } catch (cause) {
    caught = cause;
  }
  expect(caught).toBeInstanceOf(CandidatePlacementContractError);
  expect(caught).toMatchObject({
    name: "CandidatePlacementContractError",
    code: "invalid-placement-contract",
    operationIndex: null,
  });
  if (rawCause) expect(caught).not.toBe(rawCause);
  return caught as CandidatePlacementContractError;
}

function accessorInput<T extends object>(
  input: T,
  key: PropertyKey,
  rawCause: Error,
): T {
  return Object.defineProperty({ ...input }, key, {
    enumerable: true,
    get: () => {
      throw rawCause;
    },
  }) as T;
}

function inheritedInput<T extends object>(input: T): T {
  return Object.assign(Object.create({ inherited: true }), input) as T;
}

describe("candidate placement contracts", () => {
  it("never leaks a secondary raw error while classifying hostile proxy failures", () => {
    const secondaryRawError = new Error("secondary raw error must not escape");
    const hostileCause = Object.create(null) as { toString: () => string };
    hostileCause.toString = () => {
      throw secondaryRawError;
    };
    const hostileObject = new Proxy(
      {},
      {
        getPrototypeOf: () => {
          throw hostileCause;
        },
        ownKeys: () => {
          throw hostileCause;
        },
      },
    );
    const hostileOperations = new Proxy(
      [],
      {
        getPrototypeOf: () => {
          throw hostileCause;
        },
        ownKeys: () => {
          throw hostileCause;
        },
      },
    );

    captureContractError(
      () => parseCandidateOperationsArtifact(hostileObject),
      secondaryRawError,
    );
    captureContractError(
      () => hashCandidateOperations(hostileOperations),
      secondaryRawError,
    );
  });

  it.each([
    [
      "binding",
      parseCandidatePlacementBinding,
      () => validBinding(),
      "candidateId",
      () => ({ ...validBinding(), rootBindings: rootBindings(65) }),
    ],
    [
      "operations artifact",
      parseCandidateOperationsArtifact,
      () => ({
        schemaVersion: 1,
        effectiveSourceHash: SHA_A,
        frozenTargetSnapshotHash: SHA_B,
        operations: [],
      }),
      "operations",
      () => ({
        schemaVersion: 1,
        effectiveSourceHash: SHA_A,
        frozenTargetSnapshotHash: SHA_B,
        operations: new Array(10_001),
      }),
    ],
    [
      "source map",
      parseDesignProgramSourceMap,
      () => ({ effectiveSourceHash: SHA_A, entries: [] }),
      "entries",
      () => ({ effectiveSourceHash: SHA_A, entries: new Array(10_001) }),
    ],
  ])(
    "wraps %s accessor, prototype, and limit failures in the public contract error",
    (_label, parse, validInput, accessorKey, limitInput) => {
      const rawCause = new Error("raw accessor failure must not escape");
      captureContractError(
        () => parse(accessorInput(validInput(), accessorKey, rawCause)),
        rawCause,
      );
      captureContractError(() => parse(inheritedInput(validInput())));
      captureContractError(() => parse(limitInput()));
    },
  );

  it("parses and deeply freezes an exact top-level authorization with a valid self-hash", () => {
    const parsed = parseCandidatePlacementAuthorization(validAuthorization());

    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.target)).toBe(true);
    if (parsed.target.kind !== "top-level-canvas") {
      expect.unreachable("expected the top-level target");
    }
    expect(Object.isFrozen(parsed.target.hostOrigin)).toBe(true);
    expect(() =>
      parseCandidatePlacementAuthorization({ ...validAuthorization(), future: true }),
    ).toThrow(/exact/i);
    expect(() =>
      parseCandidatePlacementAuthorization({
        ...validAuthorization(),
        authorizationHash: SHA_B,
      }),
    ).toThrow(/hash/i);
  });

  it("parses exact child-slot authorizations and rejects unsafe IDs, invalid digests, and bounds", () => {
    const payload = {
      schemaVersion: 1 as const,
      authorizationId: "authorization-child",
      sourceSnapshotHash: SHA_A,
      scope: "extend-section" as const,
      maxCreatedRoots: 2,
      target: {
        kind: "child-slot" as const,
        parentId: "parent-1",
        anchorChildId: "child-1",
        relation: "after" as const,
        expectedParentHash: SHA_A,
        expectedSiblingOrderHash: SHA_B,
        expectedLayoutKind: "horizontal-auto" as const,
      },
    };
    const input = { ...payload, authorizationHash: hashCanonicalJsonValue(payload) };

    expect(parseCandidatePlacementAuthorization(input).target.kind).toBe("child-slot");
    expect(() =>
      parseCandidatePlacementAuthorization({
        ...input,
        sourceSnapshotHash: SHA_A.toUpperCase(),
      }),
    ).toThrow(/lowercase sha256/i);
    const unsafe = { ...payload, authorizationId: "__proto__" };
    expect(() =>
      parseCandidatePlacementAuthorization({
        ...unsafe,
        authorizationHash: hashCanonicalJsonValue(unsafe),
      }),
    ).toThrow(/reserved/i);
    const outsideBounds = {
      ...validAuthorizationPayload(),
      target: {
        ...validAuthorizationPayload().target,
        hostOrigin: { x: 10_000_001, y: 0 },
      },
    };
    expect(() =>
      parseCandidatePlacementAuthorization({
        ...outsideBounds,
        authorizationHash: hashCanonicalJsonValue(outsideBounds),
      }),
    ).toThrow(/range/i);
  });

  it.each([
    [
      "top-level target",
      () => {
        const payload = validAuthorizationPayload();
        return parseCandidatePlacementAuthorization({
          ...payload,
          target: { ...payload.target, extra: true },
          authorizationHash: hashCanonicalJsonValue({
            ...payload,
            target: { ...payload.target, extra: true },
          }),
        });
      },
    ],
    [
      "top-level host origin",
      () => {
        const payload = validAuthorizationPayload();
        if (payload.target.kind !== "top-level-canvas") {
          throw new Error("expected top-level target fixture");
        }
        const target = {
          ...payload.target,
          hostOrigin: { ...payload.target.hostOrigin, extra: true },
        };
        return parseCandidatePlacementAuthorization({
          ...payload,
          target,
          authorizationHash: hashCanonicalJsonValue({ ...payload, target }),
        });
      },
    ],
    [
      "child-slot target",
      () => {
        const payload = {
          schemaVersion: 1 as const,
          authorizationId: "authorization-child-exact",
          sourceSnapshotHash: SHA_A,
          scope: "extend-section" as const,
          maxCreatedRoots: 1,
          target: {
            kind: "child-slot" as const,
            parentId: "parent-1",
            anchorChildId: null,
            relation: "append" as const,
            expectedParentHash: SHA_A,
            expectedSiblingOrderHash: SHA_B,
            expectedLayoutKind: "overlay" as const,
          },
        };
        const target = { ...payload.target, extra: true };
        return parseCandidatePlacementAuthorization({
          ...payload,
          target,
          authorizationHash: hashCandidatePlacementAuthorizationPayload(payload),
        });
      },
    ],
    [
      "root binding",
      () =>
        parseCandidatePlacementBinding({
          ...validBinding(),
          rootBindings: [{ ...rootBinding("root-a", 0), extra: true }],
        }),
    ],
    [
      "binding",
      () => parseCandidatePlacementBinding({ ...validBinding(), extra: true }),
    ],
    [
      "operations artifact",
      () =>
        parseCandidateOperationsArtifact({
          schemaVersion: 1,
          effectiveSourceHash: SHA_A,
          frozenTargetSnapshotHash: SHA_B,
          operations: [],
          extra: true,
        }),
    ],
    [
      "source-map entry",
      () =>
        parseDesignProgramSourceMap({
          effectiveSourceHash: SHA_A,
          entries: [
            {
              sourceNodeId: "source-1",
              nativeNodeIds: ["native-1"],
              origin: "generated",
              extra: true,
            },
          ],
        }),
    ],
  ])("rejects extra keys on the %s shape", (_shape, parse) => {
    expect(parse).toThrow(/exact/i);
  });

  it.each([
    [
      "authorization",
      () =>
        parseCandidatePlacementAuthorization({
          ...validAuthorization(),
          target: new Array(10_001),
        }),
    ],
    [
      "binding",
      () =>
        parseCandidatePlacementBinding({
          ...validBinding(),
          rootBindings: new Array(10_001),
        }),
    ],
    [
      "guard",
      () =>
        parseCandidatePlacementGuard({
          authorizationHash: validBinding().authorizationHash,
          rootBindings: new Array(10_001),
          placementOperationHash: SHA_A,
        }),
    ],
    [
      "operations artifact",
      () =>
        parseCandidateOperationsArtifact({
          schemaVersion: 1,
          effectiveSourceHash: SHA_A,
          frozenTargetSnapshotHash: SHA_B,
          operations: new Array(10_001),
        }),
    ],
    [
      "source map",
      () =>
        parseDesignProgramSourceMap({
          effectiveSourceHash: SHA_A,
          entries: new Array(10_001),
        }),
    ],
  ])("rejects oversized %s containers before cloning them", (_entrypoint, parse) => {
    expect(parse).toThrow(/too large/i);
  });

  it.each([
    [
      "binding",
      "binding.rootBindings",
      () => parseCandidatePlacementBinding({ ...validBinding(), rootBindings: rootBindings(65) }),
    ],
    [
      "guard",
      "guard.rootBindings",
      () =>
        parseCandidatePlacementGuard({
          authorizationHash: validBinding().authorizationHash,
          rootBindings: rootBindings(65),
          placementOperationHash: SHA_A,
        }),
    ],
  ])(
    "rejects 65 %s roots in the path-specific pre-allocation guard",
    (_entrypoint, expectedPath, parse) => {
      expect(parse).toThrow(`${expectedPath} is too large`);
    },
  );

  it("enforces the canonical byte budget before parsing a source map", () => {
    const entries = Array.from({ length: 10_000 }, (_, index) => ({
      sourceNodeId: `source-${index}-${"x".repeat(900)}`,
      nativeNodeIds: [`native-${index}`],
      origin: "generated" as const,
    }));

    expect(() =>
      parseDesignProgramSourceMap({ effectiveSourceHash: SHA_A, entries }),
    ).toThrow(/byte bound/i);
  });

  it("requires non-empty, contiguous, uniquely bound placement roots", () => {
    expect(() =>
      parseCandidatePlacementBinding({ ...validBinding(), rootBindings: [] }),
    ).toThrow(/non-empty/i);
    expect(() =>
      parseCandidatePlacementBinding({
        ...validBinding(),
        rootBindings: [rootBinding("a", 1), rootBinding("b", 0)],
      }),
    ).toThrow(/ordinal/i);
    expect(() =>
      parseCandidatePlacementBinding({
        ...validBinding(),
        rootBindings: [rootBinding("a", 0), rootBinding("a", 1)],
      }),
    ).toThrow(/duplicate/i);
  });

  it("derives an isolated, deeply frozen guard from a binding", () => {
    const input = validBinding();
    const guard = guardFromCandidatePlacementBinding(input);

    expect(guard).toEqual({
      authorizationHash: input.authorizationHash,
      rootBindings: input.rootBindings,
      placementOperationHash: input.placementOperationHash,
    });
    expect(guard.rootBindings).not.toBe(input.rootBindings);
    expect(Object.isFrozen(guard)).toBe(true);
    expect(Object.isFrozen(guard.rootBindings)).toBe(true);
    expect(Object.isFrozen(guard.rootBindings[0])).toBe(true);
    expect(() => parseCandidatePlacementGuard({ ...guard, extra: true })).toThrow(
      /exact/i,
    );
  });

  it("parses frozen operation artifacts and source maps with unique source and native IDs", () => {
    const artifact = parseCandidateOperationsArtifact({
      schemaVersion: 1,
      effectiveSourceHash: SHA_A,
      frozenTargetSnapshotHash: SHA_B,
      operations: [{ kind: "insertNode", node: candidateNode("root-1") }],
    });
    const sourceMap = parseDesignProgramSourceMap({
      effectiveSourceHash: SHA_A,
      entries: [
        {
          sourceNodeId: "source-1",
          nativeNodeIds: ["native-1"],
          origin: "generated",
        },
      ],
    });

    expect(Object.isFrozen(artifact.operations)).toBe(true);
    expect(Object.isFrozen(sourceMap.entries[0]?.nativeNodeIds)).toBe(true);
    expect(sourceMap.effectiveSourceHash).toBe(artifact.effectiveSourceHash);
    expect(() =>
      parseDesignProgramSourceMap({
        ...sourceMap,
        entries: [
          ...sourceMap.entries,
          {
            sourceNodeId: "source-1",
            nativeNodeIds: ["native-2"],
            origin: "generated",
          },
        ],
      }),
    ).toThrow(/duplicate source/i);
    expect(() =>
      parseDesignProgramSourceMap({
        ...sourceMap,
        entries: [
          ...sourceMap.entries,
          {
            sourceNodeId: "source-2",
            nativeNodeIds: ["native-1"],
            origin: "authorized-fragment",
          },
        ],
      }),
    ).toThrow(/duplicate native/i);
  });
});

describe("candidate placement fingerprints", () => {
  it("snapshots descriptors before hashing and rejects an over-budget descriptor snapshot", () => {
    const descriptorOperations = Array.from({ length: 600 }, (_, index) => ({
      kind: "removeCollectionItem" as const,
      nodeId: `node-${index}`,
      itemId: `fill-${index}`,
    }));
    const oversizedItemId = "x".repeat(16_384);
    const overBudgetLiveOperations = descriptorOperations.map((operation) => ({
      ...operation,
      itemId: oversizedItemId,
    }));
    let liveValueReads = 0;
    const hostileOperations = new Proxy(descriptorOperations, {
      get: (target, property, receiver) => {
        if (typeof property === "string" && /^(0|[1-9]\d*)$/.test(property)) {
          liveValueReads += 1;
          return overBudgetLiveOperations[Number(property)];
        }
        return Reflect.get(target, property, receiver);
      },
    });

    const digest = hashCandidateOperations(hostileOperations);

    expect(liveValueReads).toBe(0);
    expect(digest).toBe(hashCanonicalJsonValue(descriptorOperations));
    expect(digest).not.toBe(hashCanonicalJsonValue(overBudgetLiveOperations));
    captureContractError(() =>
      hashCandidateOperations(overBudgetLiveOperations),
    );
  });

  it("hashes the complete strictly parsed operation sequence with a fixed canonical vector", () => {
    const operations = [
      {
        kind: "removeCollectionItem",
        nodeId: "node-1",
        itemId: "fill-1",
      },
      {
        kind: "placeCandidateRoot",
        nodeId: "root-1",
        parentId: null,
        index: 0,
        position: { x: 12, y: -4 },
      },
    ] as const;

    expect(hashCandidateOperations(operations)).toBe(
      "sha256:5745e328790056cc053f0ecb34b09ad34cc1d021d54601ce3283450ea359c170",
    );
    expect(hashCandidateOperations([...operations].reverse())).not.toBe(
      hashCandidateOperations(operations),
    );
    expect(
      hashCandidateOperations([
        { ...operations[0], itemId: "fill-2" },
        operations[1],
      ]),
    ).not.toBe(hashCandidateOperations(operations));
    expect(() =>
      hashCandidateOperations([{ ...operations[0], extra: true }]),
    ).toThrow(CandidatePlacementContractError);
  });

  it("uses canonical object identity and ordered siblings for placement hashes", () => {
    const first = hashCandidatePlacementAuthorizationPayload(validAuthorizationPayload());
    const reordered = hashCandidatePlacementAuthorizationPayload({
      target: validAuthorizationPayload().target,
      maxCreatedRoots: 1,
      scope: "greenfield-screen",
      sourceSnapshotHash: SHA_A,
      authorizationId: "authorization-1",
      schemaVersion: 1,
    });

    expect(first).toBe(reordered);
    expect(hashPlacementSiblingOrder("parent", ["a", "b"])).not.toBe(
      hashPlacementSiblingOrder("parent", ["b", "a"]),
    );
    expect(hashPlacementPageRoots("page", ["a", "b"])).not.toBe(
      hashPlacementPageRoots("page", ["b", "a"]),
    );
    expect(
      hashCandidatePlacementOperations([
        {
          kind: "placeCandidateRoot",
          nodeId: "root",
          parentId: null,
          index: 0,
          position: { x: 10, y: 20 },
        },
      ]),
    ).not.toBe(
      hashCandidatePlacementOperations([
        {
          kind: "placeCandidateRoot",
          nodeId: "root",
          parentId: null,
          index: 0,
          position: { x: 20, y: 10 },
        },
      ]),
    );
  });

  it("fingerprints the serialized live parent record and root subtree", async () => {
    const workspace = await WorkspaceTesting.open({
      workspaceId: "candidate-placement-fingerprints",
    });
    try {
      const graph = workspace.getPages()[0]!.sceneGraph;
      const parent = createNode("frame");
      parent.id = "parent";
      const child = createNode("rect");
      child.id = "child";
      graph.addNode(parent);
      graph.addNode(child, parent.id);

      const snapshot = encodeNativeSceneSnapshot(graph, graph.getRootIds());
      const parentRecord = snapshot.nodes.find((node) => node.id === parent.id);
      expect(hashPlacementParentRecord(graph, parent.id)).toBe(
        hashCanonicalJsonValue(parentRecord),
      );
      expect(hashCandidateRootSubtree(graph, parent.id)).toBe(
        hashNativeSceneSnapshot(encodeNativeSceneSnapshot(graph, [parent.id])),
      );
      expect(() => hashPlacementParentRecord(graph, "missing")).toThrow(/missing/i);
      expect(() => hashCandidateRootSubtree(graph, "missing")).toThrow(/missing/i);
      expect(() => hashCandidateRootSubtree(graph, child.id)).toThrow(/root/i);
    } finally {
      await workspace.destroy();
    }
  });
});
