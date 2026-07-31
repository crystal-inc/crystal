// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspacePreviewCheckpointScheduler } from '@/features/workspace-preview/lifecycle/WorkspacePreviewCheckpointScheduler';

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  return { promise: new Promise((done) => { resolve = done; }), resolve };
}

const previewGenerator = vi.hoisted(() => ({
  markSnapshotStale: vi.fn(async () => undefined),
  generateSnapshot: vi.fn(async () => ({ status: 'committed' as const })),
  repair: vi.fn(async () => undefined),
}));
const recordVisit = vi.hoisted(() => vi.fn(async () => undefined));
const openResult = vi.hoisted(() => deferred<FakeDoc>());
const detachRevision = vi.hoisted(() => vi.fn());
let revisionListener:
  | ((snapshot: {
      workspaceId: string;
      update: Uint8Array;
      stateVector: Uint8Array;
      revision: string;
    }) => void)
  | undefined;

class FakeDoc {
  readonly undo = {
    addTrackedOrigin: () => {},
    removeTrackedOrigin: () => {},
  };
  readonly pages = [
    { id: 'workspace-1/first', sceneGraph: {} },
    { id: 'workspace-1/second', sceneGraph: {} },
  ];

  getPages() {
    return this.pages;
  }
  subscribePages() {
    return () => {};
  }
  subscribeRevision(listener: NonNullable<typeof revisionListener>) {
    revisionListener = listener;
    return detachRevision;
  }
  subscribeEditingSessions() {
    return () => {};
  }
  getLocalEditingNodeId() {
    return null;
  }
  captureSnapshot() {
    return {
      workspaceId: 'workspace-1',
      update: new Uint8Array(),
      stateVector: new Uint8Array(),
      revision: 'captured',
    };
  }
  atomic<T>(_label: string, callback: () => T | Promise<T>) {
    return callback();
  }
  async destroy() {}
}

vi.mock('@repo/workspace', () => ({
  WorkspaceDoc: { open: vi.fn(() => openResult.promise) },
}));
vi.mock('@/features/workspace-catalog', () => ({
  useWorkspaceCatalog: () => ({
    catalog: { recordVisit },
    identity: { userId: 'local-user' },
  }),
}));
vi.mock('@/features/workspace-preview', () => ({
  useWorkspacePreviewRuntime: () => ({ generator: previewGenerator }),
}));
vi.mock('@/features/workspace-surface', () => ({
  createWorkspaceSurface: vi.fn(() => ({})),
}));
vi.mock('@/features/editor/core/engine/presenceProvider', () => ({
  presenceProvider: {},
}));
vi.mock('@/features/editor/core/stores/scene', () => ({
  attachSceneGraph: vi.fn(() => () => {}),
}));
vi.mock('@/features/editor/core/stores/activePage', () => ({
  useActivePageStore: {
    getState: vi.fn(() => ({ activePageId: 'workspace-1/second', setActivePageId: vi.fn() })),
    subscribe: vi.fn(() => () => {}),
  },
}));
vi.mock('@/features/editor/core/workspace/selectionPruning', () => ({
  attachSelectionPruning: vi.fn(() => () => {}),
}));
vi.mock('@/features/editor/core/fonts/bootstrapBundledFonts', () => ({
  bootstrapBundledFonts: vi.fn(async () => undefined),
}));
vi.mock('@/features/editor/core/fonts/bootstrapWebFonts', () => ({
  loadDocumentFonts: vi.fn(async () => ({ scanned: [], failed: [] })),
  createDocObserverHandle: vi.fn(() => ({ rewireForScene: vi.fn(), dispose: vi.fn() })),
}));
vi.mock('@/dev/DevAi', () => ({
  startDevAi: vi.fn(async () => undefined),
}));

import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useBootstrapWorkspace preview lifecycle', () => {
  beforeEach(() => {
    revisionListener = undefined;
    detachRevision.mockClear();
    previewGenerator.markSnapshotStale.mockClear();
    previewGenerator.generateSnapshot.mockClear();
    previewGenerator.repair.mockClear();
  });

  it('connects one ready document, checkpoints its first page, and flushes before disposal', async () => {
    vi.useFakeTimers();
    const flush = vi.spyOn(
      WorkspacePreviewCheckpointScheduler.prototype,
      'flushBestEffort',
    );
    const dispose = vi.spyOn(WorkspacePreviewCheckpointScheduler.prototype, 'dispose');
    const hook = renderHook(() => useBootstrapWorkspace('workspace-1'));

    openResult.resolve(new FakeDoc());
    await vi.waitFor(() => expect(hook.result.current.state).toBe('ready'));
    expect(revisionListener).toBeTypeOf('function');

    const snapshot = {
      workspaceId: 'workspace-1',
      update: new Uint8Array([1]),
      stateVector: new Uint8Array([2]),
      revision: 'after-second-page-selected',
    };
    act(() => {
      revisionListener?.(snapshot);
      vi.advanceTimersByTime(20_000);
    });
    await vi.waitFor(() =>
      expect(previewGenerator.generateSnapshot).toHaveBeenCalledWith({
        snapshot,
        firstPageId: 'workspace-1/first',
      }),
    );

    hook.unmount();
    expect(detachRevision).toHaveBeenCalledOnce();
    expect(flush).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
  });
});
