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

import * as Y from 'yjs';
import { SceneGraph } from '@repo/engine/scene';
import {
  WorkspaceDoc,
  type WorkspaceDocOptions,
  type WorkspaceUndoFactory,
} from './design-document/WorkspaceDoc';
import type { WorkspacePersistenceFactory } from './persistence/types';
import { configureWorkspaceBackend } from './design-document/workspaceBackend';

/**
 * `CRYSTAL_WORKSPACE_BACKEND=compact` runs a test process on the compact
 * store: every document a test opens (through this module or `WorkspaceDoc`)
 * defaults to it. Read once, when the test helpers load.
 */
const envBackend =
  typeof process !== 'undefined'
    ? process.env.CRYSTAL_WORKSPACE_BACKEND
    : undefined;
if (envBackend === 'compact' || envBackend === 'yjs')
  configureWorkspaceBackend(envBackend);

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

  /** Open an in-memory document on the compact store (see `CompactWorkspaceOptions`). */
  openCompact(
    opts: Omit<WorkspaceDocOptions, 'backend'>,
  ): Promise<WorkspaceDoc> {
    return WorkspaceDoc.__openInMemoryForTesting({
      ...opts,
      backend: 'compact',
    });
  },

  /** Apply a persistence-shaped Yjs update after construction, then run the real schema gate. */
  openFromUpdate(
    opts: WorkspaceDocOptions,
    update: Uint8Array,
    undoFactory?: WorkspaceUndoFactory,
  ): Promise<WorkspaceDoc> {
    return WorkspaceDoc.__openFromUpdateForTesting(
      opts,
      update,
      undoFactory ?? null,
    );
  },

  /** Inspect attachment state around a deliberately failing hydration gate. */
  inspectUpdateGate(opts: WorkspaceDocOptions, update: Uint8Array) {
    return WorkspaceDoc.__inspectUpdateGateForTesting(opts, update);
  },

  inspectPersistentOpenFailure(
    opts: WorkspaceDocOptions,
    factory: WorkspacePersistenceFactory,
  ) {
    return WorkspaceDoc.__inspectPersistentOpenFailureForTesting(opts, factory);
  },

  /** Run a test-only outer Yjs transaction around workspace mutations. */
  runYTransaction(doc: WorkspaceDoc, fn: () => void): void {
    // Compact: one outer transaction on both stores, as one Y.Doc transaction
    // covered every write before.
    const compact = doc.compactDocument;
    if (compact) compact.transact(null, () => doc.ydoc.transact(fn));
    else doc.ydoc.transact(fn);
  },

  /** Apply a remote-shaped update to an already initialized test document. */
  applyYUpdate(doc: WorkspaceDoc, update: Uint8Array): void {
    Y.applyUpdate(doc.ydoc, update.slice());
  },

  /**
   * Build a standalone `SceneGraph` backed by a throwaway Y.Doc. Useful for
   * invariant suites that want synchronous setup without spinning up a full
   * `WorkspaceDoc`. Writes still flow through the observer + shadow cache,
   * so `subscribeStructure` / `subscribeAll` / `subscribeNode` fire exactly
   * like production.
   */
  createStandaloneSceneGraph(): SceneGraph {
    const ydoc = new Y.Doc();
    const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
    return new SceneGraph(ydoc, yNodes, { kind: 'test' });
  },
} as const;

/** In-memory Web Locks port for Node unit tests; held callbacks own their lease. */
export function createTestWebLocks() {
  const held = new Map<
    string,
    { readers: number; writer: boolean; waiters: (() => void)[] }
  >();
  return {
    async request<T>(
      name: string,
      options: { mode?: 'shared' | 'exclusive'; ifAvailable?: boolean },
      callback: (
        lock: { name: string; mode: 'shared' | 'exclusive' } | null,
      ) => T | PromiseLike<T>,
    ): Promise<T> {
      const state = held.get(name) ?? {
        readers: 0,
        writer: false,
        waiters: [],
      };
      held.set(name, state);
      const mode = options.mode ?? 'exclusive';
      while (state.writer || (mode === 'exclusive' && state.readers > 0)) {
        if (options.ifAvailable) return await callback(null);
        await new Promise<void>((resolve) => state.waiters.push(resolve));
      }
      if (mode === 'shared') state.readers += 1;
      else state.writer = true;
      try {
        return await callback({ name, mode });
      } finally {
        if (mode === 'shared') state.readers -= 1;
        else state.writer = false;
        for (const wake of state.waiters.splice(0)) wake();
      }
    },
  };
}
