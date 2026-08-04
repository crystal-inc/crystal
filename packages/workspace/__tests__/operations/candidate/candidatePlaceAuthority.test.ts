import { describe, expect, it } from "vitest";
import {
  assertAuthority,
  mutableRegionOfAuthority,
  parseCandidateAuthority,
  CandidateAuthorityError,
  type CandidateAuthorityV1,
} from "../../../src/operations/candidate/candidateAuthority";
import {
  hashCandidatePlacementAuthorizationPayload,
  type CandidatePlacementAuthorizationV1,
} from "../../../src/operations/candidate/candidatePlacementContracts";
import type { CandidateOperationEnvelope } from "../../../src/operations/candidate/candidateOperation";

const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;

function placementAuthority(
  rootIds: readonly string[] = ["root-1", "root-2"],
): CandidateAuthorityV1 {
  const payload: Omit<CandidatePlacementAuthorizationV1, "authorizationHash"> = {
    schemaVersion: 1,
    authorizationId: "placement-authority-1",
    sourceSnapshotHash: SHA_A,
    scope: "extend-section",
    maxCreatedRoots: 2,
    target: {
      kind: "child-slot",
      parentId: "project-parent",
      anchorChildId: null,
      relation: "append",
      expectedParentHash: SHA_A,
      expectedSiblingOrderHash: SHA_B,
      expectedLayoutKind: "overlay",
    },
  };
  const authorization = {
    ...payload,
    authorizationHash: hashCandidatePlacementAuthorizationPayload(payload),
  };
  return {
    mode: "candidate-place",
    authorization,
    guard: {
      authorizationHash: authorization.authorizationHash,
      rootBindings: rootIds.map((candidateRootNodeId, ordinal) => ({
        candidateRootNodeId,
        ordinal,
        expectedRootHash: SHA_A,
      })),
      placementOperationHash: SHA_B,
    },
  } as CandidateAuthorityV1;
}

function envelope(
  index: number,
  kind: CandidateOperationEnvelope["kind"],
  parts: Partial<Omit<CandidateOperationEnvelope, "index" | "kind">> = {},
): CandidateOperationEnvelope {
  return {
    index,
    kind,
    declaresNodeId: parts.declaresNodeId ?? null,
    targetNodeId: parts.targetNodeId ?? null,
    parentNodeId: parts.parentNodeId ?? null,
  };
}

function placement(
  index: number,
  nodeId: string,
  parentId: string | null = "project-parent",
): CandidateOperationEnvelope {
  return envelope(index, "placeCandidateRoot" as CandidateOperationEnvelope["kind"], {
    targetNodeId: nodeId,
    parentNodeId: parentId,
  });
}

describe("candidate-place authority", () => {
  it("parses exactly mode, authorization, and guard", () => {
    const authority = placementAuthority();
    const parsed = parseCandidateAuthority(authority);

    expect(parsed).toEqual(authority);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(() =>
      parseCandidateAuthority({ ...authority, future: true }),
    ).toThrow(/exactly the keys/i);
  });

  it("rejects an accessor-backed placement envelope without invoking the accessor", () => {
    const authority = placementAuthority();
    let authorizationReads = 0;
    Object.defineProperty(authority, "authorization", {
      enumerable: true,
      get: () => {
        authorizationReads += 1;
        return undefined;
      },
    });

    expect(() => parseCandidateAuthority(authority)).toThrow(/data property/i);
    expect(authorizationReads).toBe(0);
  });

  it("rejects a non-plain placement envelope before it dispatches its mode", () => {
    const authority = Object.assign(
      Object.create({ inherited: true }) as Record<string, unknown>,
      placementAuthority(),
    );

    expect(() => parseCandidateAuthority(authority)).toThrow(/non-JSON prototype/i);
  });

  it("bounds the authority envelope before exact-key validation", () => {
    const authority = Object.fromEntries(
      Array.from({ length: 10_001 }, (_, index) => [`field-${index}`, index]),
    );

    expect(() => parseCandidateAuthority(authority)).toThrow(/too many fields/i);
  });

  it("keeps the ordinary mutable region empty", () => {
    expect(mutableRegionOfAuthority(placementAuthority()).size).toBe(0);
  });

  it("rejects a guard for another authorization", () => {
    const authority = placementAuthority() as Extract<
      CandidateAuthorityV1,
      { mode: "candidate-place" }
    >;

    expect(() =>
      parseCandidateAuthority({
        ...authority,
        guard: { ...authority.guard, authorizationHash: SHA_B },
      }),
    ).toThrow(/authorization.*guard|guard.*authorization/i);
  });

  it.each([
    ["candidate-create", { mode: "candidate-create" } as CandidateAuthorityV1],
    [
      "candidate-patch",
      {
        mode: "candidate-patch",
        parentSourceMapHash: SHA_A,
        mutableBaseNodeIds: [],
        protectedProjectNodeIds: [],
        preconditions: [],
      } as CandidateAuthorityV1,
    ],
  ])("refuses placement under %s", (_mode, authority) => {
    expect(() =>
      assertAuthority([placement(0, "root-1")], authority, new Set(["project-parent"])),
    ).toThrow(CandidateAuthorityError);
  });

  it("admits a create-only prefix followed by the exact ordered placement suffix", () => {
    const envelopes = [
      envelope(0, "createVariableSet"),
      envelope(1, "insertNode", { declaresNodeId: "root-1" }),
      envelope(2, "insertNode", { declaresNodeId: "root-2" }),
      placement(3, "root-1"),
      placement(4, "root-2"),
    ];

    expect(() =>
      assertAuthority(envelopes, placementAuthority(), new Set(["project-parent"])),
    ).not.toThrow();
  });

  it.each([
    ["no placement suffix", [envelope(0, "insertNode", { declaresNodeId: "root-1" })]],
    [
      "a repeated root",
      [
        envelope(0, "insertNode", { declaresNodeId: "root-1" }),
        envelope(1, "insertNode", { declaresNodeId: "root-2" }),
        placement(2, "root-1"),
        placement(3, "root-1"),
      ],
    ],
    [
      "a binding out of order",
      [
        envelope(0, "insertNode", { declaresNodeId: "root-1" }),
        envelope(1, "insertNode", { declaresNodeId: "root-2" }),
        placement(2, "root-2"),
        placement(3, "root-1"),
      ],
    ],
    [
      "a missing bound root",
      [
        envelope(0, "insertNode", { declaresNodeId: "root-1" }),
        placement(1, "root-1"),
      ],
    ],
    [
      "an operation after placement",
      [
        envelope(0, "insertNode", { declaresNodeId: "root-1" }),
        envelope(1, "insertNode", { declaresNodeId: "root-2" }),
        placement(2, "root-1"),
        envelope(3, "setVariable"),
        placement(4, "root-2"),
      ],
    ],
  ])("refuses %s", (_reason, envelopes) => {
    expect(() =>
      assertAuthority(envelopes, placementAuthority(), new Set(["project-parent"])),
    ).toThrow(CandidateAuthorityError);
  });

  it("does not let ordinary operations use the authorized existing parent", () => {
    const envelopes = [
      envelope(0, "insertNode", {
        declaresNodeId: "root-1",
        parentNodeId: "project-parent",
      }),
      envelope(1, "insertNode", { declaresNodeId: "root-2" }),
      placement(2, "root-1"),
      placement(3, "root-2"),
    ];

    expect(() =>
      assertAuthority(envelopes, placementAuthority(), new Set(["project-parent"])),
    ).toThrow(/protected|not created|not authorized/i);
  });
});
