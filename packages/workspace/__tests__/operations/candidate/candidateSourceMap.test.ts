import { describe, expect, it } from "vitest";
import {
  hashCandidateSourceMapProjection,
  snapshotCandidateSourceMap,
} from "../../../src/operations/candidate/candidateSourceMap";

describe("F0 candidate source-map identity", () => {
  it("is stable under map-entry and native-id order permutations", () => {
    const first = snapshotCandidateSourceMap(
      new Map([
        ["source-b", ["native-2", "native-1"]],
        ["source-a", ["native-4", "native-3"]],
      ]),
    );
    const permuted = snapshotCandidateSourceMap(
      new Map([
        ["source-a", ["native-3", "native-4"]],
        ["source-b", ["native-1", "native-2"]],
      ]),
    );

    expect(hashCandidateSourceMapProjection(first)).toBe(
      hashCandidateSourceMapProjection(permuted),
    );
    expect(first).toEqual({
      schemaVersion: 1,
      entries: [
        { sourceNodeId: "source-a", nativeNodeIds: ["native-3", "native-4"] },
        { sourceNodeId: "source-b", nativeNodeIds: ["native-1", "native-2"] },
      ],
    });
  });

  it("changes identity when the consumed mapping changes", () => {
    const first = snapshotCandidateSourceMap(
      new Map([["source-a", ["native-1"]]]),
    );
    const changed = snapshotCandidateSourceMap(
      new Map([["source-a", ["native-2"]]]),
    );

    expect(hashCandidateSourceMapProjection(first)).not.toBe(
      hashCandidateSourceMapProjection(changed),
    );
  });

  it("keeps duplicate native ids visible in the canonical projection", () => {
    const projection = snapshotCandidateSourceMap(
      new Map([["source-a", ["native-1", "native-1"]]]),
    );

    expect(projection.entries[0]?.nativeNodeIds).toEqual([
      "native-1",
      "native-1",
    ]);
  });
});
