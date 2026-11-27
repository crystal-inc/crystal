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
  getUserPages() {
    return this.getPages();
  }
  getPages() {
    return [
      {
        id: `${this.id}/page1`,
        // Opaque apart from the node map the bootstrap's one font scan reads.
        sceneGraph: { getAllNodes: () => new Map() },
      },
    ];
  }
  getFonts() {
    return [];
  }
  subscribePages(_cb: () => void): () => void {
    return () => {};
  }
  subscribeRevision(_cb: () => void): () => void {
    return () => {};
  }
  getRevision(): string {
    return `${this.id}/revision`;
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

vi.mock('@/features/workspace-surface', () => ({
  createWorkspaceSurface: vi.fn(() => ({})),
}));

const documentPresence = vi.hoisted(() => ({}));
vi.mock('@/features/editor/core/engine/presenceProvider', () => ({
  getDocumentPresence: vi.fn(() => documentPresence),
}));

vi.mock('@/features/editor/core/stores/scene', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@/features/editor/core/stores/scene')
  >()),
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
// `startDocumentFontLoad` also has to resolve (the bootstrap awaits its
// local faces), and the observer attach + dispose are no-ops here.
vi.mock('@/features/editor/core/fonts/bootstrapBundledFonts', () => ({
  bootstrapBundledFonts: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/features/editor/core/fonts/bootstrapWebFonts', () => ({
  startDocumentFontLoad: vi.fn(() => ({
    local: Promise.resolve(),
    done: Promise.resolve({ scanned: [], failed: [] }),
  })),
  createDocObserverHandle: vi.fn(() => ({
    rewireForScene: vi.fn(),
    dispose: vi.fn(),
  })),
}));

// Analytics observe the real document's transactions, which the fake lacks.
vi.mock('@/features/product-analytics/core/observeMeaningfulWork', () => ({
  observeMeaningfulWork: () => ({ dispose: () => {} }),
}));

// `useBootstrapWorkspace` also indirectly references `attachPagesPruning` and
// `attachActivePageGuard` — they live in the same file's helpers, so they
// don't need mocking. (If a future refactor moves them to a separate module,
// add corresponding mocks here.)

import { createWorkspaceSurface } from '@/features/workspace-surface';
import {
  createDocObserverHandle,
  startDocumentFontLoad,
} from '@/features/editor/core/fonts/bootstrapWebFonts';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  getCurrentDoc,
  setCurrentDoc,
} from '@/features/editor/core/engine/currentDoc';

function flushMicrotasks(): Promise<void> {
  return new Promise((res) => setTimeout(res, 0));
}

beforeEach(() => {
  setCurrentDoc(null);
  openCalls.length = 0;
  activePageState.activePageId = null;
  vi.clearAllMocks();
  delete window.__seed;
  delete window.__seedTokens;
  delete window.__designerDebug;
});

afterEach(() => {
  cleanup();
  setCurrentDoc(null);
  delete window.__seed;
  delete window.__seedTokens;
  delete window.__designerDebug;
  vi.restoreAllMocks();
});

describe('useBootstrapWorkspace', () => {
  it('attaches the renderer to a provider-owned document without opening or destroying another copy', async () => {
    const document = new FakeDoc('provider-owned');
    const { result, unmount } = renderHook(() =>
      useBootstrapWorkspace(
        'provider-owned',
        document as unknown as WorkspaceDoc,
      ),
    );

    await act(async () => {
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(result.current.state).toBe('ready');
    expect(openCalls).toHaveLength(0);
    expect(createWorkspaceSurface).toHaveBeenCalledWith(
      document,
      documentPresence,
      expect.any(AbortSignal),
    );
    expect(getCurrentDoc()).toBe(document);

    unmount();
    expect(getCurrentDoc()).toBeNull();
    expect(document.destroyed).toBe(false);
  });

  it('removes document-bound dev helpers when the editor unmounts', async () => {
    const { unmount } = renderHook(() =>
      useBootstrapWorkspace('ws-debug-cleanup'),
    );
    const doc = new FakeDoc('debug-cleanup');

    await act(async () => {
      openCalls[0]!.resolve({ workspaceId: 'ws-debug-cleanup', doc });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(window.__seed).toBeTypeOf('function');
    expect(window.__seedTokens).toBeTypeOf('function');
    expect(window.__designerDebug).toBeDefined();

    unmount();

    expect(window.__seed).toBeUndefined();
    expect(window.__seedTokens).toBeUndefined();
    expect(window.__designerDebug).toBeUndefined();
    expect(doc.destroyed).toBe(true);
  });

  it("scans the first page's text once for both the font observer and the warm-up", async () => {
    // Each scan reads every text document of the page (~0.2-0.5 s on
    // modern-100k). The observer's attach-time probe and the warm-up ask the
    // same question of the same scene, so they share one answer.
    const document = new FakeDoc('one-font-scan');
    const page = document.getPages()[0]!;
    const getAllNodes = vi.fn(() => new Map());
    page.sceneGraph.getAllNodes = getAllNodes;
    document.getPages = () => [page];
    renderHook(() =>
      useBootstrapWorkspace(
        'one-font-scan',
        document as unknown as WorkspaceDoc,
      ),
    );
    await act(async () => {
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(getAllNodes).toHaveBeenCalledTimes(1);
    const handed = vi.mocked(createDocObserverHandle).mock.calls[0]?.[3];
    expect(handed).toBeDefined();
    expect(vi.mocked(startDocumentFontLoad).mock.calls[0]?.[4]).toBe(handed);
  });

  it("is ready only once the document's own faces are registered, not its network ones", async () => {
    // A face arriving after the canvas's first projection sends every text
    // using it through measurement and layout again.
    const local = deferred<void>();
    const network = deferred<{ scanned: []; failed: [] }>();
    vi.mocked(startDocumentFontLoad).mockReturnValueOnce({
      local: local.promise,
      done: network.promise,
    });
    const document = new FakeDoc('local-faces');
    const { result } = renderHook(() =>
      useBootstrapWorkspace('local-faces', document as unknown as WorkspaceDoc),
    );
    await act(async () => {
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(result.current.state).not.toBe('ready');

    await act(async () => {
      local.resolve();
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(result.current.state).toBe('ready');
    network.resolve({ scanned: [], failed: [] });
  });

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
    const winnerHelpers = {
      seed: window.__seed,
      seedTokens: window.__seedTokens,
      debug: window.__designerDebug,
    };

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
    expect(window.__seed).toBe(winnerHelpers.seed);
    expect(window.__seedTokens).toBe(winnerHelpers.seedTokens);
    expect(window.__designerDebug).toBe(winnerHelpers.debug);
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
});
