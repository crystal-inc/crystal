import { hashCanonicalJsonValue } from "@repo/shared";

export interface CandidateSourceMapProjectionEntryV1 {
  readonly sourceNodeId: string;
  readonly nativeNodeIds: readonly string[];
}

/**
 * Canonical identity of the exact source-to-native mapping projection consumed
 * by candidate-patch in F0. F1 will bind this projection to the durable full
 * `DesignProgramSourceMapV1` artifact and its lineage.
 */
export interface CandidateSourceMapProjectionV1 {
  readonly schemaVersion: 1;
  readonly entries: readonly CandidateSourceMapProjectionEntryV1[];
}

/**
 * Snapshot a caller-owned map into an immutable, deterministic projection.
 * Ordering is not semantic; duplicate native ids are deliberately retained so
 * later set-exact precondition validation can reject them instead of hiding
 * malformed input through de-duplication.
 */
export function snapshotCandidateSourceMap(
  sourceMap: ReadonlyMap<string, readonly string[]>,
): CandidateSourceMapProjectionV1 {
  const entries = [...sourceMap.entries()]
    .map(([sourceNodeId, nativeNodeIds]) =>
      Object.freeze({
        sourceNodeId,
        nativeNodeIds: Object.freeze([...nativeNodeIds].sort()),
      }),
    )
    .sort((left, right) =>
      left.sourceNodeId < right.sourceNodeId
        ? -1
        : left.sourceNodeId > right.sourceNodeId
          ? 1
          : 0,
    );

  return Object.freeze({
    schemaVersion: 1 as const,
    entries: Object.freeze(entries),
  });
}

export function hashCandidateSourceMapProjection(
  projection: CandidateSourceMapProjectionV1,
): string {
  return hashCanonicalJsonValue(projection);
}

export function candidateSourceMapEntry(
  projection: CandidateSourceMapProjectionV1,
  sourceNodeId: string,
): readonly string[] | undefined {
  return projection.entries.find((entry) => entry.sourceNodeId === sourceNodeId)
    ?.nativeNodeIds;
}
