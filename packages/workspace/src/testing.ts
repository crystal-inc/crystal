/**
 * Test-only helpers for `@repo/workspace`. Import via:
 *
 *   import { WorkspaceTesting } from '@repo/workspace/testing';
 *   const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
 *
 * Anything exported here bypasses persistence, uses non-canonical origins,
 * or otherwise deviates from production semantics. NEVER import this module
 * from production code: the subpath export exists specifically so it's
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
 * `WorkspaceDoc.open(...)`: the `.open` shape mirrors production so test
 * call sites read naturally.
 */
export const WorkspaceTesting = {
  /**
   * Open a `WorkspaceDoc` without attaching persistence. State lives only
   * in memory for the instance's lifetime: all writes are lost when the
   * instance is destroyed. Suited for unit/integration tests that need a
   * working doc without coordinating fake-indexeddb cleanup.
   *
   * For tests that SHOULD exercise the persistence path, use the regular
   * `WorkspaceDoc.open(...)` with a unique `workspaceId` per test: the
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

/**
 * A minimal TrueType face for font-selection tests: an sfnt table directory
 * holding an OS/2 table with `weightClass` and, when `wght` is given, an
 * `fvar` table with that weight axis. `marker` is the last byte, so tests can
 * tell otherwise identical faces apart. No glyphs: not renderable.
 */
export function syntheticFontFace(options: {
  weightClass: number;
  wght?: { min: number; default: number; max: number };
  marker?: number;
}): Uint8Array {
  const tables: [string, Uint8Array][] = [];
  const os2 = new Uint8Array(8);
  new DataView(os2.buffer).setUint16(4, options.weightClass);
  tables.push(['OS/2', os2]);
  if (options.wght) {
    const fvar = new Uint8Array(16 + 20);
    const data = new DataView(fvar.buffer);
    data.setUint16(4, 16); // axesArrayOffset
    data.setUint16(8, 1); // axisCount
    data.setUint16(10, 20); // axisSize
    fvar.set([0x77, 0x67, 0x68, 0x74], 16); // 'wght'
    data.setInt32(20, options.wght.min * 65536);
    data.setInt32(24, options.wght.default * 65536);
    data.setInt32(28, options.wght.max * 65536);
    tables.push(['fvar', fvar]);
  }
  const header = 12 + tables.length * 16;
  const size =
    header + tables.reduce((sum, [, body]) => sum + body.length, 0) + 1;
  const bytes = new Uint8Array(size);
  const data = new DataView(bytes.buffer);
  data.setUint32(0, 0x00010000);
  data.setUint16(4, tables.length);
  let offset = header;
  tables.forEach(([tag, body], index) => {
    const entry = 12 + index * 16;
    for (let i = 0; i < 4; i++) bytes[entry + i] = tag.charCodeAt(i);
    data.setUint32(entry + 8, offset);
    data.setUint32(entry + 12, body.length);
    bytes.set(body, offset);
    offset += body.length;
  });
  bytes[size - 1] = options.marker ?? 0;
  return bytes;
}
