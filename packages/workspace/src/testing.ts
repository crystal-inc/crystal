/**
 * Test-only helpers for `@repo/workspace`. Import via:
 *
 *   import { WorkspaceTesting } from '@repo/workspace/testing';
 *   const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
 *
 * Anything exported here bypasses persistence, uses non-canonical origins,
 * or otherwise deviates from production semantics. NEVER import this module
 * from production code — the subpath export exists specifically so it's
 * visible in grep/lint and easy to prohibit outside `__tests__/**`.
 */

import { WorkspaceDoc, type WorkspaceDocOptions } from './doc/WorkspaceDoc';

/**
 * Testing factory for `WorkspaceDoc`. Namespace sibling to
 * `WorkspaceDoc.open(...)` — the `.open` shape mirrors production so test
 * call sites read naturally.
 */
export const WorkspaceTesting = {
  /**
   * Open a `WorkspaceDoc` without attaching persistence. State lives only
   * in memory for the instance's lifetime — all writes are lost when the
   * instance is destroyed. Suited for unit/integration tests that need a
   * working doc without coordinating fake-indexeddb cleanup.
   *
   * For tests that SHOULD exercise the persistence path, use the regular
   * `WorkspaceDoc.open(...)` with a unique `workspaceId` per test — the
   * IDB database name is derived from the id, so distinct ids stay
   * isolated.
   */
  open(opts: WorkspaceDocOptions): Promise<WorkspaceDoc> {
    return WorkspaceDoc.__openInMemoryForTesting(opts);
  },
} as const;
