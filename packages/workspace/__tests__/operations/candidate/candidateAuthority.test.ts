import { describe, expect, it } from "vitest";
import {
  assertAuthority,
  parseCandidateAuthority,
  CandidateAuthorityError,
  type CandidateAuthorityV1,
} from "../../../src/operations/candidate/candidateAuthority";
import type { CandidateOperationEnvelope } from "../../../src/operations/candidate/candidateOperation";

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
    parentSourceMapHash: "sha256:parent",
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
});

describe("parseCandidateAuthority", () => {
  it("defaults to candidate-create for undefined", () => {
    expect(parseCandidateAuthority(undefined)).toEqual({
      mode: "candidate-create",
    });
  });

  it("rejects an unknown mode", () => {
    expect(() => parseCandidateAuthority({ mode: "candidate-place" })).toThrow(
      /unknown authority mode/i,
    );
  });

  it("rejects extra keys on a create authority", () => {
    expect(() =>
      parseCandidateAuthority({ mode: "candidate-create", extra: 1 }),
    ).toThrow();
  });

  it("freezes the parsed result", () => {
    const parsed = parseCandidateAuthority({
      mode: "candidate-patch",
      parentSourceMapHash: "sha256:p",
      mutableBaseNodeIds: ["a"],
      protectedProjectNodeIds: [],
      preconditions: [],
    });
    expect(Object.isFrozen(parsed)).toBe(true);
  });
});
