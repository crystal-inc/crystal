import { hashCanonicalJsonValue } from "@repo/shared";
import { describe, expect, it } from "vitest";
import {
  CandidateCommitContractError,
  dependencyHashForCandidateCommit,
  hashCandidateCommitCapability,
  hashCandidateCommitDependencyReadSet,
  hashCandidateCommitDependencyState,
  hashCandidateCommitReceipt,
  parseCandidateCommitCapability,
  parseCandidateCommitDependencyReadSet,
  parseCandidateCommitDependencyState,
  parseCandidateCommitReceipt,
  parseCandidateCommitReceiptEvidence,
  type CandidateCommitCapabilityV1,
  type CandidateCommitDependencyReadSetV1,
  type CandidateCommitDependencyStateV1,
  type CandidateCommitReceiptV1,
  type FrontierArtifactKindV1,
  type OwnerScopedArtifactRefV1,
} from "../../../src/operations/candidate";

const SHA_A = `sha256:${"a".repeat(64)}`;
const SHA_B = `sha256:${"b".repeat(64)}`;
const SHA_C = `sha256:${"c".repeat(64)}`;
const EXPIRES_AT = "2026-08-04T12:00:00.000Z";

function artifactRef<K extends FrontierArtifactKindV1>(
  kind: K,
  overrides: Partial<OwnerScopedArtifactRefV1<K>> = {},
): OwnerScopedArtifactRefV1<K> {
  return {
    tenantId: "tenant-1",
    workspaceId: "workspace-1",
    ownerId: "owner-1",
    runId: "run-1",
    artifactId: `${kind}-1`,
    kind,
    sha256: SHA_A,
    byteLength: 128,
    expiresAt: EXPIRES_AT,
    ...overrides,
  };
}

function capability(
  overrides: Partial<CandidateCommitCapabilityV1> = {},
): CandidateCommitCapabilityV1 {
  return {
    schemaVersion: 1,
    capabilityId: "capability-1",
    runId: "run-1",
    contextRef: artifactRef("frontier-context"),
    portfolioContextEpoch: 7,
    finalGenerationPathManifestHash: SHA_A,
    decisionRef: artifactRef("portfolio-decision", { sha256: SHA_B }),
    decisionHash: SHA_B,
    operationHash: SHA_A,
    placementOperationHash: SHA_B,
    placementBindingHash: SHA_C,
    expectedRelevantTargetHash: SHA_A,
    dependencyReadSetHash: SHA_B,
    expectedDependencyStateHash: SHA_C,
    expectedPlacementStateHash: SHA_A,
    expiresAt: EXPIRES_AT,
    singleUseNonceHash: SHA_C,
    ...overrides,
  };
}

function dependencyReadSet(): CandidateCommitDependencyReadSetV1 {
  const entries = [
    {
      kind: "resource" as const,
      ref: artifactRef("native-resources", {
        artifactId: "resources-1",
        sha256: SHA_A,
      }),
    },
    {
      kind: "copy-risk-evidence" as const,
      ref: artifactRef("copy-risk-evidence", {
        artifactId: "evidence-1",
        sha256: SHA_B,
      }),
    },
  ].sort((left, right) =>
    dependencyHashForCandidateCommit(left).localeCompare(
      dependencyHashForCandidateCommit(right),
    ),
  );
  return { schemaVersion: 1, entries };
}

function dependencyState(
  readSet = dependencyReadSet(),
): CandidateCommitDependencyStateV1 {
  return {
    schemaVersion: 1,
    entries: readSet.entries.map((entry, index) => ({
      dependencyHash: dependencyHashForCandidateCommit(entry),
      authorizationEpoch: index + 10,
      tombstoneEpoch: index + 20,
      state: "authorized" as const,
    })),
  };
}

function receipt(
  overrides: Partial<CandidateCommitReceiptV1> = {},
): CandidateCommitReceiptV1 {
  return {
    commitId: "commit-1",
    commitIdempotencyKey: "idempotency-1",
    capabilityHash: SHA_A,
    decisionHash: SHA_B,
    operationHash: SHA_A,
    placementOperationHash: SHA_B,
    copyRiskDecisionHash: SHA_C,
    disciplinePolicyHash: SHA_A,
    previousSnapshotHash: SHA_B,
    committedSnapshotHash: SHA_C,
    createdRootNodeIds: ["root-1", "root-2"],
    touchedParentNodeIds: ["parent-1"],
    undoGroupId: "action-1",
    ...overrides,
  };
}

function captureContractError(run: () => unknown): CandidateCommitContractError {
  let caught: unknown;
  try {
    run();
  } catch (cause) {
    caught = cause;
  }
  expect(caught).toBeInstanceOf(CandidateCommitContractError);
  expect(caught).toMatchObject({
    name: "CandidateCommitContractError",
    code: "invalid-commit-contract",
    operationIndex: null,
  });
  return caught as CandidateCommitContractError;
}

describe("candidate commit contracts", () => {
  it("parses, snapshots, deeply freezes, and hashes the exact normative capability", () => {
    const input = capability();
    const parsed = parseCandidateCommitCapability(input);
    const expectedHash = hashCanonicalJsonValue({
      domain: "frontier-candidate-commit-capability-v1",
      value: input,
    });

    expect(parsed).toEqual(input);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.contextRef)).toBe(true);
    expect(Object.isFrozen(parsed.decisionRef)).toBe(true);
    expect(hashCandidateCommitCapability(parsed)).toBe(expectedHash);
    expect(hashCandidateCommitCapability(parsed)).toBe(
      "sha256:b82422dedaeb6caf267627d08b045e94ad0daf53f2f9c4eadf7aea3b02d87fb9",
    );

    (input.contextRef as { artifactId: string }).artifactId = "mutated";
    expect(parsed.contextRef.artifactId).toBe("frontier-context-1");
    expect(hashCandidateCommitCapability(parsed)).toBe(expectedHash);
  });

  it("hashes the bounded descriptor snapshot without a second live read", () => {
    const descriptorInput = capability();
    const liveInput = capability({ operationHash: SHA_C });
    let liveReads = 0;
    const proxy = new Proxy(liveInput, {
      get(target, key, receiver) {
        liveReads += 1;
        return Reflect.get(target, key, receiver);
      },
      getOwnPropertyDescriptor(_target, key) {
        return Object.getOwnPropertyDescriptor(descriptorInput, key);
      },
    });

    expect(hashCandidateCommitCapability(proxy)).toBe(
      hashCandidateCommitCapability(descriptorInput),
    );
    expect(liveReads).toBe(0);
  });

  it.each([
    ["capabilityId", { capabilityId: "capability-2" }],
    ["context ref", { contextRef: artifactRef("frontier-context", { sha256: SHA_B }) }],
    ["epoch", { portfolioContextEpoch: 8 }],
    [
      "decision",
      {
        decisionRef: artifactRef("portfolio-decision", { sha256: SHA_C }),
        decisionHash: SHA_C,
      },
    ],
    ["operation", { operationHash: SHA_B }],
    ["placement operation", { placementOperationHash: SHA_C }],
    ["placement binding", { placementBindingHash: SHA_A }],
    ["target", { expectedRelevantTargetHash: SHA_B }],
    ["read set", { dependencyReadSetHash: SHA_C }],
    ["dependency state", { expectedDependencyStateHash: SHA_A }],
    ["placement state", { expectedPlacementStateHash: SHA_B }],
    ["expiry", { expiresAt: "2026-08-04T11:59:59.000Z" }],
    ["nonce", { singleUseNonceHash: SHA_A }],
  ])("changes the capability hash when %s changes", (_label, patch) => {
    expect(hashCandidateCommitCapability(capability(patch))).not.toBe(
      hashCandidateCommitCapability(capability()),
    );
  });

  it.each([
    ["top-level", { extra: true }],
    ["context ref", { contextRef: { ...artifactRef("frontier-context"), extra: true } }],
    ["decision ref", { decisionRef: { ...artifactRef("portfolio-decision"), extra: true } }],
  ])("rejects unknown fields in the %s capability boundary", (_label, patch) => {
    captureContractError(() =>
      parseCandidateCommitCapability({ ...capability(), ...patch }),
    );
  });

  it("enforces capability owner scope, run, kinds, workspace, numbers, digests, and dates", () => {
    const invalidInputs = [
      capability({
        contextRef: artifactRef("frontier-context", { ownerId: "other-owner" }),
      }),
      capability({
        decisionRef: artifactRef("portfolio-decision", { runId: "other-run" }),
      }),
      { ...capability(), contextRef: artifactRef("frontier-task") },
      { ...capability(), decisionRef: artifactRef("portfolio-comparison") },
      capability({ portfolioContextEpoch: -1 }),
      capability({ portfolioContextEpoch: 1.5 }),
      capability({ singleUseNonceHash: SHA_A.toUpperCase() }),
      capability({ expiresAt: "2026-08-04T12:00:00Z" }),
      capability({
        contextRef: artifactRef("frontier-context", { byteLength: Number.MAX_SAFE_INTEGER + 1 }),
      }),
      capability({ capabilityId: "__proto__" }),
      capability({
        decisionRef: artifactRef("portfolio-decision", { sha256: SHA_A }),
      }),
      capability({
        contextRef: artifactRef("frontier-context", {
          expiresAt: "2026-08-04T11:59:59.000Z",
        }),
      }),
    ];

    for (const input of invalidInputs) {
      captureContractError(() => parseCandidateCommitCapability(input));
    }
  });

  it("normalizes accessor, inherited-prototype, cycle, allocation, and hostile proxy failures", () => {
    const accessor = Object.defineProperty({ ...capability() }, "runId", {
      enumerable: true,
      get: () => {
        throw new Error("raw accessor must not escape");
      },
    });
    const inherited = Object.assign(Object.create({ inherited: true }), capability());
    const cyclic = capability() as CandidateCommitCapabilityV1 & { self?: unknown };
    cyclic.self = cyclic;
    const oversized = capability({ capabilityId: "x".repeat(16_385) });
    const tooManyDependencies = {
      schemaVersion: 1,
      entries: new Array(2_049),
    };
    const secondary = new Error("secondary must not escape");
    const hostile = new Proxy(
      {},
      {
        ownKeys: () => {
          throw Object.assign(Object.create(null), {
            toString: () => {
              throw secondary;
            },
          });
        },
      },
    );

    for (const input of [accessor, inherited, cyclic, oversized, hostile]) {
      const caught = captureContractError(() =>
        parseCandidateCommitCapability(input),
      );
      expect(caught).not.toBe(secondary);
    }
    captureContractError(() =>
      parseCandidateCommitDependencyReadSet(tooManyDependencies),
    );
  });

  it("parses a sorted unique dependency read set and binds its domain-separated hashes", () => {
    const input = dependencyReadSet();
    const parsed = parseCandidateCommitDependencyReadSet(input);

    expect(parsed).toEqual(input);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.entries)).toBe(true);
    expect(Object.isFrozen(parsed.entries[0]?.ref)).toBe(true);
    expect(hashCandidateCommitDependencyReadSet(parsed)).toBe(
      hashCanonicalJsonValue({
        domain: "frontier-candidate-commit-dependency-read-set-v1",
        value: input,
      }),
    );
    expect(dependencyHashForCandidateCommit(parsed.entries[0]!)).toBe(
      hashCanonicalJsonValue({
        domain: "frontier-candidate-commit-dependency-v1",
        value: parsed.entries[0],
      }),
    );
  });

  it("allows an empty dependency read set but rejects unsorted, duplicate, or invalid kinds", () => {
    expect(
      parseCandidateCommitDependencyReadSet({ schemaVersion: 1, entries: [] }),
    ).toEqual({ schemaVersion: 1, entries: [] });

    const sorted = dependencyReadSet();
    captureContractError(() =>
      parseCandidateCommitDependencyReadSet({
        ...sorted,
        entries: [...sorted.entries].reverse(),
      }),
    );
    captureContractError(() =>
      parseCandidateCommitDependencyReadSet({
        ...sorted,
        entries: [sorted.entries[0], sorted.entries[0]],
      }),
    );
    captureContractError(() =>
      parseCandidateCommitDependencyReadSet({
        schemaVersion: 1,
        entries: [{ kind: "future-kind", ref: artifactRef("frontier-context") }],
      }),
    );
    captureContractError(() =>
      parseCandidateCommitDependencyReadSet({
        schemaVersion: 1,
        entries: [
          { kind: "resource", ref: artifactRef("candidate-source") },
        ],
      }),
    );
  });

  it("requires every dependency to share one owner scope", () => {
    const input = dependencyReadSet();
    const foreign = input.entries.map((entry, index) =>
      index === 0
        ? {
            ...entry,
            ref: { ...entry.ref, workspaceId: "other-workspace" },
          }
        : entry,
    );
    const sorted = foreign.sort((left, right) =>
      dependencyHashForCandidateCommit(left).localeCompare(
        dependencyHashForCandidateCommit(right),
      ),
    );
    captureContractError(() =>
      parseCandidateCommitDependencyReadSet({ schemaVersion: 1, entries: sorted }),
    );
  });

  it("parses exact observed dependency state against the exact read set", () => {
    const readSet = parseCandidateCommitDependencyReadSet(dependencyReadSet());
    const input = dependencyState(readSet);
    const parsed = parseCandidateCommitDependencyState(input, readSet);

    expect(parsed).toEqual(input);
    expect(Object.isFrozen(parsed.entries)).toBe(true);
    expect(hashCandidateCommitDependencyState(parsed, readSet)).toBe(
      hashCanonicalJsonValue({
        domain: "frontier-candidate-commit-dependency-state-v1",
        value: input,
      }),
    );
  });

  it("will not hash dependency state without exact read-set correspondence", () => {
    const readSet = parseCandidateCommitDependencyReadSet(dependencyReadSet());
    const state = dependencyState(readSet);
    captureContractError(() =>
      hashCandidateCommitDependencyState(
        { ...state, entries: state.entries.slice(1) },
        readSet,
      ),
    );
  });

  it("rejects missing, reordered, foreign, duplicate, invalid, and asynchronous dependency state", async () => {
    const readSet = parseCandidateCommitDependencyReadSet(dependencyReadSet());
    const input = dependencyState(readSet);
    const cases: unknown[] = [
      { ...input, entries: input.entries.slice(1) },
      { ...input, entries: [...input.entries].reverse() },
      {
        ...input,
        entries: input.entries.map((entry, index) =>
          index === 0 ? { ...entry, dependencyHash: SHA_C } : entry,
        ),
      },
      { ...input, entries: [input.entries[0], input.entries[0]] },
      {
        ...input,
        entries: input.entries.map((entry, index) =>
          index === 0 ? { ...entry, authorizationEpoch: -1 } : entry,
        ),
      },
      {
        ...input,
        entries: input.entries.map((entry, index) =>
          index === 0 ? { ...entry, state: "future" } : entry,
        ),
      },
      Promise.resolve(input),
    ];

    for (const value of cases) {
      captureContractError(() =>
        parseCandidateCommitDependencyState(value, readSet),
      );
    }
    await Promise.resolve();
  });

  it("parses exact receipt evidence and a durable receipt with unique bounded IDs", () => {
    const evidence = parseCandidateCommitReceiptEvidence({
      copyRiskDecisionHash: SHA_A,
      disciplinePolicyHash: SHA_B,
    });
    const parsedReceipt = parseCandidateCommitReceipt(receipt());

    expect(evidence).toEqual({
      copyRiskDecisionHash: SHA_A,
      disciplinePolicyHash: SHA_B,
    });
    expect(Object.isFrozen(evidence)).toBe(true);
    expect(parsedReceipt).toEqual(receipt());
    expect(Object.isFrozen(parsedReceipt.createdRootNodeIds)).toBe(true);
    expect(hashCandidateCommitReceipt(parsedReceipt)).toBe(
      hashCanonicalJsonValue({
        domain: "frontier-candidate-commit-receipt-v1",
        value: receipt(),
      }),
    );
  });

  it("rejects malformed receipt evidence and receipts", () => {
    const cases: unknown[] = [
      { copyRiskDecisionHash: SHA_A },
      { copyRiskDecisionHash: SHA_A, disciplinePolicyHash: SHA_B, extra: true },
      receipt({ createdRootNodeIds: [] }),
      receipt({ createdRootNodeIds: ["root-1", "root-1"] }),
      receipt({ touchedParentNodeIds: ["parent-1", "parent-1"] }),
      receipt({ createdRootNodeIds: Array.from({ length: 65 }, (_, index) => `root-${index}`) }),
      receipt({ commitIdempotencyKey: "" }),
      { ...receipt(), extra: true },
    ];
    for (const input of cases) {
      const parse =
        input &&
        typeof input === "object" &&
        "copyRiskDecisionHash" in input &&
        !("commitId" in input)
          ? parseCandidateCommitReceiptEvidence
          : parseCandidateCommitReceipt;
      captureContractError(() => parse(input));
    }
  });
});
