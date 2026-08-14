import { describe, expect, it } from "vitest";
import {
  assertAuthority,
  parseCandidateAuthority,
  CandidateAuthorityError,
  type CandidateAuthorityV1,
} from "../../../src/operations/candidate/candidateAuthority";
import type { CandidateOperationEnvelope } from "../../../src/operations/candidate/candidateOperation";
import {
  hashCandidateSourceMapProjection,
  snapshotCandidateSourceMap,
} from "../../../src/operations/candidate/candidateSourceMap";

const EMPTY_SOURCE_MAP_HASH = hashCandidateSourceMapProjection(
  snapshotCandidateSourceMap(new Map()),
);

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

const CREATE: CandidateAuthorityV1 = { mode: "candidate-create" };

function patch(
  mutable: readonly string[],
  protectedIds: readonly string[] = [],
): CandidateAuthorityV1 {
  return {
    mode: "candidate-patch",
    parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
    mutableBaseNodeIds: mutable,
    protectedProjectNodeIds: protectedIds,
    preconditions: [],
  };
}

describe("assertAuthority", () => {
  it("admits a create batch that only touches ids it declared", () => {
    const envelopes = [
      envelope(0, "insertNode", { declaresNodeId: "a" }),
      envelope(1, "insertNode", { declaresNodeId: "b", parentNodeId: "a" }),
      envelope(2, "updateComponent", { targetNodeId: "b" }),
    ];

    expect(() =>
      assertAuthority(envelopes, CREATE, new Set(["frozen-1"])),
    ).not.toThrow();
  });

  it("refuses a create batch that targets a frozen node", () => {
    const envelopes = [
      envelope(0, "updateComponent", { targetNodeId: "frozen-1" }),
    ];

    expect(() =>
      assertAuthority(envelopes, CREATE, new Set(["frozen-1"])),
    ).toThrow(CandidateAuthorityError);
  });

  it("admits a patch batch that touches a mutable base node", () => {
    const envelopes = [
      envelope(0, "updateComponent", { targetNodeId: "base-1" }),
    ];

    expect(() =>
      assertAuthority(envelopes, patch(["base-1"]), new Set(["frozen-1"])),
    ).not.toThrow();
  });

  it("refuses a patch batch that touches a protected project node", () => {
    const envelopes = [
      envelope(0, "updateComponent", { targetNodeId: "frozen-1" }),
    ];

    expect(() =>
      assertAuthority(
        envelopes,
        patch(["base-1"], ["frozen-1"]),
        new Set(["frozen-1"]),
      ),
    ).toThrow(/protected/);
  });

  it("refuses a patch batch that touches a protected node outside the frozen snapshot", () => {
    // `protectedProjectNodeIds` exists precisely for project nodes that are NOT
    // in the frozen snapshot, so the frozen backstop cannot stand in for it.
    const envelopes = [
      envelope(0, "updateComponent", { targetNodeId: "live-1" }),
    ];

    expect(() =>
      assertAuthority(envelopes, patch([], ["live-1"]), new Set()),
    ).toThrow(/protected/);
  });

  it("refuses an id named both mutable and protected", () => {
    // The dual of the frozen-overlap case: a self-contradicting authority must
    // be refused, never resolved toward the more permissive reading.
    expect(() =>
      assertAuthority([], patch(["both-1"], ["both-1"]), new Set()),
    ).toThrow(/both mutable and protected/);
  });

  it("refuses a root insert under candidate-patch", () => {
    // §20.3 — every patch operation targets the mutable set or creates a child
    // inside it. A parentless insert leaves that region entirely.
    const envelopes = [
      envelope(0, "insertNode", {
        declaresNodeId: "new-1",
        parentNodeId: null,
      }),
    ];

    try {
      assertAuthority(envelopes, patch(["base-1"]), new Set());
      expect.unreachable("expected an authority violation");
    } catch (error) {
      expect(error).toBeInstanceOf(CandidateAuthorityError);
      expect((error as CandidateAuthorityError).operationIndex).toBe(0);
      expect((error as CandidateAuthorityError).message).toMatch(/root/);
    }
  });

  it("admits a root insert under candidate-create", () => {
    const envelopes = [
      envelope(0, "insertNode", {
        declaresNodeId: "new-1",
        parentNodeId: null,
      }),
    ];

    expect(() => assertAuthority(envelopes, CREATE, new Set())).not.toThrow();
  });

  it("refuses mutableBaseNodeIds that names a frozen-project node", () => {
    // §20.3:3364 — the mutable set can never contain a node from the frozen
    // source project. The frozen snapshot is the backstop, so a caller that
    // claims otherwise is refused rather than believed.
    expect(() =>
      assertAuthority([], patch(["frozen-1"]), new Set(["frozen-1"])),
    ).toThrow(/frozen source project/);
  });

  it("keeps checking later entries after an unusable id", () => {
    // Regression guard: assertCandidateReferenceOrder uses `return` here, so a
    // malformed id aborts validation of everything after it. Authority must not
    // inherit that shape.
    const envelopes = [
      envelope(0, "insertNode", { declaresNodeId: null }),
      envelope(1, "updateComponent", { targetNodeId: "frozen-1" }),
    ];

    expect(() =>
      assertAuthority(envelopes, CREATE, new Set(["frozen-1"])),
    ).toThrow(CandidateAuthorityError);
  });

  it("reports the violating operation index", () => {
    const envelopes = [
      envelope(0, "insertNode", { declaresNodeId: "a" }),
      envelope(1, "updateComponent", { targetNodeId: "frozen-1" }),
    ];

    try {
      assertAuthority(envelopes, CREATE, new Set(["frozen-1"]));
      expect.unreachable("expected an authority violation");
    } catch (error) {
      expect(error).toBeInstanceOf(CandidateAuthorityError);
      expect((error as CandidateAuthorityError).operationIndex).toBe(1);
    }
  });

  it.each([
    "createVariableSet",
    "setVariable",
    "createVariableCollection",
    "addVariableMode",
    "setActiveVariableMode",
  ] as const)(
    "refuses global variable authoring kind %s under candidate-patch",
    (kind) => {
      try {
        assertAuthority([envelope(7, kind)], patch([]), new Set());
        expect.unreachable("expected an authority violation");
      } catch (error) {
        expect(error).toBeInstanceOf(CandidateAuthorityError);
        expect((error as CandidateAuthorityError).operationIndex).toBe(7);
        expect((error as CandidateAuthorityError).message).toContain(kind);
      }
    },
  );

  it("keeps global variable authoring available under candidate-create", () => {
    const envelopes = [
      envelope(0, "createVariableSet"),
      envelope(1, "setVariable"),
      envelope(2, "createVariableCollection"),
      envelope(3, "addVariableMode"),
      envelope(4, "setActiveVariableMode"),
    ];

    expect(() => assertAuthority(envelopes, CREATE, new Set())).not.toThrow();
  });
});

describe("parseCandidateAuthority", () => {
  it("defaults to candidate-create for undefined", () => {
    expect(parseCandidateAuthority(undefined)).toEqual({
      mode: "candidate-create",
    });
  });

  it("rejects an unknown mode", () => {
    expect(() => parseCandidateAuthority({ mode: "candidate-future" })).toThrow(
      /unknown authority mode/i,
    );
  });

  it("rejects a non-object input", () => {
    expect(() => parseCandidateAuthority("candidate-create")).toThrow(
      /must be an object/,
    );
  });

  it("rejects an array input", () => {
    expect(() =>
      parseCandidateAuthority([{ mode: "candidate-create" }]),
    ).toThrow(/must be an object/);
  });

  it("rejects extra keys on a create authority", () => {
    expect(() =>
      parseCandidateAuthority({ mode: "candidate-create", extra: 1 }),
    ).toThrow();
  });

  it("rejects extra keys on a patch authority", () => {
    expect(() =>
      parseCandidateAuthority({
        mode: "candidate-patch",
        parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
        mutableBaseNodeIds: [],
        protectedProjectNodeIds: [],
        preconditions: [],
        extra: 1,
      }),
    ).toThrow(/exactly the keys/);
  });

  it("freezes the parsed result", () => {
    const parsed = parseCandidateAuthority({
      mode: "candidate-patch",
      parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
      mutableBaseNodeIds: ["a"],
      protectedProjectNodeIds: [],
      preconditions: [],
    });
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it("rejects a parent source-map hash that is not lowercase sha256 hex", () => {
    expect(() =>
      parseCandidateAuthority({
        mode: "candidate-patch",
        parentSourceMapHash: "sha256:p",
        mutableBaseNodeIds: [],
        protectedProjectNodeIds: [],
        preconditions: [],
      }),
    ).toThrow(/lowercase sha256 digest/);
  });
});

describe("parseCandidateAuthority preconditions", () => {
  function withPreconditions(preconditions: unknown): unknown {
    return {
      mode: "candidate-patch",
      parentSourceMapHash: EMPTY_SOURCE_MAP_HASH,
      mutableBaseNodeIds: [],
      protectedProjectNodeIds: [],
      preconditions,
    };
  }

  function parsePreconditions(preconditions: unknown) {
    const parsed = parseCandidateAuthority(withPreconditions(preconditions));
    if (parsed.mode !== "candidate-patch") {
      throw new Error("expected a patch authority");
    }
    return parsed.preconditions;
  }

  it("parses all three precondition kinds", () => {
    expect(
      parsePreconditions([
        { kind: "node-hash", nodeId: "n1", expectedHash: "sha256:n1" },
        { kind: "parent", nodeId: "n2", expectedParentId: "p2" },
        {
          kind: "source-map",
          sourceNodeId: "s3",
          expectedNativeNodeIds: ["a", "b"],
        },
      ]),
    ).toEqual([
      { kind: "node-hash", nodeId: "n1", expectedHash: "sha256:n1" },
      { kind: "parent", nodeId: "n2", expectedParentId: "p2" },
      {
        kind: "source-map",
        sourceNodeId: "s3",
        expectedNativeNodeIds: ["a", "b"],
      },
    ]);
  });

  it("rejects an unknown precondition kind", () => {
    expect(() =>
      parsePreconditions([{ kind: "node-exists", nodeId: "n1" }]),
    ).toThrow(/not a known precondition kind/);
  });

  it("rejects extra keys on a precondition", () => {
    expect(() =>
      parsePreconditions([
        { kind: "parent", nodeId: "n1", expectedParentId: "p1", extra: 1 },
      ]),
    ).toThrow(/exactly the keys/);
  });

  it("rejects expectedNativeNodeIds that is not an array", () => {
    expect(() =>
      parsePreconditions([
        { kind: "source-map", sourceNodeId: "s1", expectedNativeNodeIds: "a" },
      ]),
    ).toThrow(/must be an array/);
  });
});
