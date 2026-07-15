/**
 * Boundary for the one canonical persisted document format. Pre-production data with a missing or
 * different schema version is rejected; this port never rewrites snapshots.
 *
 * SKELETON: interface only.
 */
export interface DocumentProtocolPort {
  assertCurrentVersion(version: unknown): void
}
