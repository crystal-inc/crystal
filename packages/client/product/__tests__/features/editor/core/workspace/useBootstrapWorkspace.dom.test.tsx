import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';

// Mock heavy collaborators BEFORE importing the hook. Each test can then
// override behavior via the exported handles.

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const openCalls: Array<Deferred<{ workspaceId: string; doc: FakeDoc }>> = [];
const recordVisit = vi.fn<
  (
    workspaceId: string,
    userId: string,
    at: number,
    options?: { signal?: AbortSignal },
  ) => Promise<void>
>(async () => undefined);
const persistedVisits: Array<{
  workspaceId: string;
  userId: string;
  at: number;
}> = [];
const detachSceneGraph = vi.fn();

class FakeDoc {
  readonly id: string;
  destroyed = false;
  /** Minimal stub for `doc.undo` — `setCurrentDoc` toggles ySyncPluginKey
   *  on/off via `addTrackedOrigin` / `removeTrackedOrigin` when a doc is
   *  published / unpublished. The bootstrap tests don't drive PM edits so
   *  these can be no-ops, but the methods MUST exist. */
  readonly undo = {
    addTrackedOrigin: (_origin: unknown) => {},
    removeTrackedOrigin: (_origin: unknown) => {},
  };
  constructor(id: string) {
    this.id = id;
  }
  getPages() {
    return [
      {
        id: `${this.id}/page1`,
        sceneGraph: {
          /* opaque */
        },
      },
    ];
  }
  subscribePages(_cb: () => void): () => void {
    return () => {};
  }
  subscribeRevision(_cb: () => void): () => void {
    return () => {};
  }
  captureSnapshot() {
    return {
      workspaceId: this.id,
      update: new Uint8Array(),
      stateVector: new Uint8Array(),
      revision: `${this.id}/revision`,
    };
  }
  subscribeEditingSessions(_cb: () => void): () => void {
    return () => {};
  }
  getLocalEditingNodeId(): string | null {
    return null;
  }
  async destroy() {
    this.destroyed = true;
  }
  async atomic<T>(_label: string, fn: () => T | Promise<T>): Promise<T> {
    return fn();
  }
}

vi.mock('@repo/workspace', () => ({
  WorkspaceDoc: {
    open: vi.fn((_opts: { workspaceId: string }) => {
      const d = deferred<{ workspaceId: string; doc: FakeDoc }>();
      openCalls.push(d);
      return d.promise.then((r) => r.doc);
    }),
  },
}));

vi.mock('@/features/workspace-catalog', () => ({
  useOptionalWorkspaceCatalog: () => ({
    catalog: { recordVisit },
    identity: { userId: 'local-user' },
  }),
}));

vi.mock('@/features/workspace-preview', () => ({
  useOptionalWorkspacePreviewRuntime: () => ({
    generator: {
      markSnapshotStale: vi.fn(async () => undefined),
      generateSnapshot: vi.fn(async () => ({ status: 'committed' as const })),
      repair: vi.fn(async () => undefined),
    },
  }),
}));

vi.mock('@/features/workspace-surface', () => ({
  createWorkspaceSurface: vi.fn(() => ({})),
}));

vi.mock('@/dev/DevAi', () => ({
  startDevAi: vi.fn(() => Promise.resolve()),
  DevAi: () => null,
}));

vi.mock('@/features/editor/core/engine/presenceProvider', () => ({
  presenceProvider: {},
}));

vi.mock('@/features/editor/core/stores/scene', () => ({
  attachSceneGraph: vi.fn(() => detachSceneGraph),
}));

const activePageState = { activePageId: null as string | null };
const setActivePageIdMock = vi.fn((id: string | null) => {
  activePageState.activePageId = id;
});
vi.mock('@/features/editor/core/stores/activePage', () => ({
  useActivePageStore: {
    getState: vi.fn(() => ({
      activePageId: activePageState.activePageId,
      setActivePageId: setActivePageIdMock,
    })),
    subscribe: vi.fn(() => () => {}),
  },
}));

vi.mock('@/features/editor/core/workspace/selectionPruning', () => ({
  attachSelectionPruning: vi.fn(() => () => {}),
}));

// The real bootstrap awaits `bootstrapBundledFonts` (which loads and registers
// the bundled Inter faces with harfbuzzjs). None
// of that matters for the StrictMode-race tests that live here — stub
// it to a resolved no-op so the bootstrap completes synchronously.
// `loadDocumentFonts` also has to resolve (the bootstrap fires it
// fire-and-forget), and the observer attach + dispose are no-ops here.
vi.mock('@/features/editor/core/fonts/bootstrapBundledFonts', () => ({
  bootstrapBundledFonts: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/features/editor/core/fonts/bootstrapWebFonts', () => ({
  loadDocumentFonts: vi.fn(() => Promise.resolve({ scanned: [], failed: [] })),
  createDocObserverHandle: vi.fn(() => ({
    rewireForScene: vi.fn(),
    dispose: vi.fn(),
  })),
}));

// `useBootstrapWorkspace` also indirectly references `attachPagesPruning` and
// `attachActivePageGuard` — they live in the same file's helpers, so they
// don't need mocking. (If a future refactor moves them to a separate module,
// add corresponding mocks here.)

import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import {
  getCurrentDoc,
  setCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';
import { startDevAi } from '@/dev/DevAi';
import { bootstrapBundledFonts } from '@/features/editor/core/fonts/bootstrapBundledFonts';

function flushMicrotasks(): Promise<void> {
  return new Promise((res) => setTimeout(res, 0));
}

beforeEach(() => {
  setCurrentDoc(null);
  openCalls.length = 0;
  persistedVisits.length = 0;
  activePageState.activePageId = null;
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  setCurrentDoc(null);
  vi.restoreAllMocks();
});

describe('useBootstrapWorkspace', () => {
  it('publishes the doc to currentDoc once bootstrap resolves', async () => {
    const { result } = renderHook(() => useBootstrapWorkspace('ws-happy'));
    expect(result.current.state).toBe('loading');

    // Resolve the first (and only, outside StrictMode) WorkspaceDoc.open
    await act(async () => {
      openCalls[0]!.resolve({ workspaceId: 'ws-happy', doc: new FakeDoc('A') });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(result.current.state).toBe('ready');
    const published = getCurrentDoc();
    expect(published).not.toBeNull();
    expect((published as unknown as FakeDoc).id).toBe('A');
    expect(recordVisit).toHaveBeenCalledWith(
      'ws-happy',
      'local-user',
      expect.any(Number),
      { signal: expect.any(AbortSignal) },
    );
  });

  it('records no visit when bootstrap fails after opening the document', async () => {
    vi.mocked(bootstrapBundledFonts).mockRejectedValueOnce(
      new Error('font bootstrap failed'),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    renderHook(() => useBootstrapWorkspace('ws-failed-visit'));
    await act(async () => {
      openCalls[0]!.resolve({
        workspaceId: 'ws-failed-visit',
        doc: new FakeDoc('failed'),
      });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(recordVisit).not.toHaveBeenCalled();
  });

  it('does not persist a pending visit after the bootstrap is cancelled', async () => {
    const visitStarted = deferred<void>();
    const allowVisitCommit = deferred<void>();
    recordVisit.mockImplementationOnce(
      async (workspaceId, userId, at, options) => {
        visitStarted.resolve(undefined);
        await allowVisitCommit.promise;
        options?.signal?.throwIfAborted();
        persistedVisits.push({ workspaceId, userId, at });
      },
    );
    const hook = renderHook(() =>
      useBootstrapWorkspace('ws-cancelled-pending-visit'),
    );

    await act(async () => {
      openCalls[0]!.resolve({
        workspaceId: 'ws-cancelled-pending-visit',
        doc: new FakeDoc('cancelled-pending-visit'),
      });
      await visitStarted.promise;
    });
    hook.unmount();

    await act(async () => {
      allowVisitCommit.resolve(undefined);
      await flushMicrotasks();
    });

    expect(persistedVisits).toEqual([]);
  });

  it('keeps the opened document available when visit recording fails', async () => {
    recordVisit.mockRejectedValueOnce(new Error('visit failed'));
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const doc = new FakeDoc('visit-failure');

    const { result } = renderHook(() =>
      useBootstrapWorkspace('ws-visit-failure'),
    );
    await act(async () => {
      openCalls[0]!.resolve({
        workspaceId: 'ws-visit-failure',
        doc,
      });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(result.current.state).toBe('ready');
    expect(getCurrentDoc()).toBe(doc);
    expect(detachSceneGraph).not.toHaveBeenCalled();
    expect(doc.destroyed).toBe(false);
    expect(consoleWarn).toHaveBeenCalledWith(
      '[useBootstrapWorkspace] visit recording failed',
      expect.any(Error),
    );
  });

  it('records reopen visits against the same user/workspace composite', async () => {
    const first = renderHook(() => useBootstrapWorkspace('ws-reopen'));
    await act(async () => {
      openCalls[0]!.resolve({
        workspaceId: 'ws-reopen',
        doc: new FakeDoc('first'),
      });
      await flushMicrotasks();
      await flushMicrotasks();
    });
    first.unmount();

    renderHook(() => useBootstrapWorkspace('ws-reopen'));
    await act(async () => {
      openCalls[1]!.resolve({
        workspaceId: 'ws-reopen',
        doc: new FakeDoc('second'),
      });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(recordVisit).toHaveBeenCalledTimes(2);
    expect(
      recordVisit.mock.calls.map(([workspaceId, userId]) => [
        workspaceId,
        userId,
      ]),
    ).toEqual([
      ['ws-reopen', 'local-user'],
      ['ws-reopen', 'local-user'],
    ]);
  });

  it('clears currentDoc back to null when the hook unmounts after a successful boot', async () => {
    const { result, unmount } = renderHook(() =>
      useBootstrapWorkspace('ws-unmount'),
    );

    await act(async () => {
      openCalls[0]!.resolve({
        workspaceId: 'ws-unmount',
        doc: new FakeDoc('A'),
      });
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(result.current.state).toBe('ready');
    expect(getCurrentDoc()).not.toBeNull();

    unmount();
    expect(getCurrentDoc()).toBeNull();
  });

  it('does NOT publish to currentDoc for a cancelled bootstrap (loser resolves FIRST)', async () => {
    // Simulate the StrictMode-double-mount race by hand: hook A is mounted,
    // its bootstrap is in-flight; hook A unmounts (cancelled=true) and hook B
    // mounts (its own cancelled=false closure). Both run against the shared
    // `currentDoc` singleton. The historical bug nulled out the winner's
    // doc when the loser's dispose ran.
    const hookA = renderHook(() => useBootstrapWorkspace('ws-race'));
    expect(openCalls.length).toBe(1);

    // Unmount A before its bootstrap resolves — flips A's `cancelled` to true.
    hookA.unmount();

    const hookB = renderHook(() => useBootstrapWorkspace('ws-race'));
    expect(openCalls.length).toBe(2);

    const docA = new FakeDoc('A');
    const docB = new FakeDoc('B');

    // Loser resolves FIRST: bootstrap A's .then() fires with cancelled=true,
    // calls A.dispose() (must NOT touch currentDoc).
    await act(async () => {
      openCalls[0]!.resolve({ workspaceId: 'ws-race', doc: docA });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    // After A's dispose has run, currentDoc must still be null (B hasn't
    // resolved yet) — and crucially, A's dispose did NOT actively null
    // something it didn't own.
    expect(getCurrentDoc()).toBeNull();
    expect(docA.destroyed).toBe(true);

    // Now B resolves: should publish docB.
    await act(async () => {
      openCalls[1]!.resolve({ workspaceId: 'ws-race', doc: docB });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(hookB.result.current.state).toBe('ready');
    const published = getCurrentDoc() as unknown as FakeDoc | null;
    expect(published?.id).toBe('B');
    expect(docB.destroyed).toBe(false);
  });

  it('preserves currentDoc when loser resolves AFTER winner (reverse race order — the historical bug)', async () => {
    // The historically-broken scenario. Order of events that used to corrupt
    // the global:
    //   1. mount A → starts bootstrap A
    //   2. unmount A → cancelled_A = true (its dispose deferred until promise resolves)
    //   3. mount B → starts bootstrap B
    //   4. bootstrap B resolves → setCurrentDoc(docB) ✓
    //   5. bootstrap A resolves → cancelled_A is true → A.dispose() ran setCurrentDoc(null) ✗
    //
    // The fix moves setCurrentDoc out of A.dispose, so step 5 no longer
    // wipes B's published doc.
    const hookA = renderHook(() => useBootstrapWorkspace('ws-race-rev'));
    expect(openCalls.length).toBe(1);

    hookA.unmount();

    renderHook(() => useBootstrapWorkspace('ws-race-rev'));
    expect(openCalls.length).toBe(2);

    const docA = new FakeDoc('A');
    const docB = new FakeDoc('B');

    // Winner B resolves first → publishes docB.
    await act(async () => {
      openCalls[1]!.resolve({ workspaceId: 'ws-race-rev', doc: docB });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect((getCurrentDoc() as unknown as FakeDoc | null)?.id).toBe('B');

    // Loser A resolves second. Its .then() runs with cancelled=true,
    // calls A.dispose() — must NOT touch currentDoc.
    await act(async () => {
      openCalls[0]!.resolve({ workspaceId: 'ws-race-rev', doc: docA });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    // The critical assertion: B's published doc survived A's late dispose.
    const final = getCurrentDoc() as unknown as FakeDoc | null;
    expect(final?.id).toBe('B');
    expect(docA.destroyed).toBe(true);
    expect(docB.destroyed).toBe(false);
  });

  it('preserves activePageId when loser resolves AFTER winner (StrictMode race vs shared store)', async () => {
    // Same reverse-order race as the historical bug above, but for
    // `useActivePageStore.activePageId`. Without the dispose split, loser
    // bootstrap's `bootContext.dispose` would call `setActivePageId(null)`
    // unconditionally — wiping the page id the winner published, even though
    // both bootstraps set the SAME firstPage.id (no identity check possible).
    // Fix: split `bootContext.dispose` into `disposeOwnedOnly` (no shared
    // module state) and `dispose` (full reset). Loser uses owned-only.
    const hookA = renderHook(() => useBootstrapWorkspace('ws-page-race'));
    hookA.unmount();
    renderHook(() => useBootstrapWorkspace('ws-page-race'));

    const docA = new FakeDoc('A');
    const docB = new FakeDoc('B');

    // Winner B resolves first → activePageId = 'B/page1'.
    await act(async () => {
      openCalls[1]!.resolve({ workspaceId: 'ws-page-race', doc: docB });
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(activePageState.activePageId).toBe('B/page1');

    // Loser A resolves second → its dispose runs. Must NOT null out the
    // winner's activePageId.
    await act(async () => {
      openCalls[0]!.resolve({ workspaceId: 'ws-page-race', doc: docA });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    // The critical assertion: B's published activePageId survived A's late dispose.
    expect(activePageState.activePageId).toBe('B/page1');
    // Sanity: loser never wrote null. (It only wrote 'A/page1' inside its own
    // bootstrapWorkspace which the winner immediately overwrote with 'B/page1'.)
    const nullWrites = setActivePageIdMock.mock.calls.filter(
      ([id]) => id === null,
    );
    expect(nullWrites).toEqual([]);
  });

  it('aborts Dev AI before exposing a later bootstrap failure', async () => {
    const failure = new Error('font bootstrap failed');
    let devAiSignal: AbortSignal | undefined;
    vi.mocked(startDevAi).mockImplementationOnce(async (_surface, signal) => {
      devAiSignal = signal;
    });
    vi.mocked(bootstrapBundledFonts).mockRejectedValueOnce(failure);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const { result } = renderHook(() =>
      useBootstrapWorkspace('ws-post-ai-failure'),
    );

    await act(async () => {
      openCalls[0]!.resolve({
        workspaceId: 'ws-post-ai-failure',
        doc: new FakeDoc('failure'),
      });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(result.current).toMatchObject({
      state: 'error',
      error: 'font bootstrap failed',
    });
    expect(devAiSignal?.aborted).toBe(true);
    expect(recordVisit).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledWith(
      '[useBootstrapWorkspace] boot failed',
      failure,
    );
    consoleError.mockRestore();
  });
});
