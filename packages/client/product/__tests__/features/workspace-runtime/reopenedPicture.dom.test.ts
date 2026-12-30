import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { attachSceneMirrorPreview } from '@/features/editor/core/render-mirror/sceneMirrorPreview';
import { localLibraryFixture } from './_library';

const { load } = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('@/features/editor/core/render-core/loadSceneMirrorViewer', () => ({
  loadSceneMirrorViewer: load,
}));
vi.mock('@/features/editor/core/render-mirror/sceneMirrorStore', () => ({
  whenSceneMirrorStore: async () => ({
    readStill: async () => null,
    read: async () => ({
      pageId: 'page',
      firstPage: true,
      recording: {
        wireVersion: 12,
        bulk: new Uint8Array([1]),
        deltas: [],
        fonts: [],
        assets: [],
        background: null,
        byteLength: 1,
      },
    }),
  }),
}));

const detaches: Array<() => void> = [];
beforeEach(() => {
  load.mockReset();
  load.mockImplementation(async () => ({
    show() {},
    teardown() {},
    applyDeltas: async () => 0,
  }));
  vi.stubGlobal('requestAnimationFrame', (run: () => void) =>
    setTimeout(run, 0),
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.useFakeTimers();
  for (const detach of detaches.splice(0)) detach();
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
function placeholder(key: string) {
  const container = document.createElement('div');
  const detach = attachSceneMirrorPreview(key, container, () => ({
    pageId: 'page',
    cameras: { page: { x: 0, y: 0, scale: 1 } },
  }));
  detaches.push(detach);
  return {
    detach,
    showsPicture: () =>
      container.querySelector('canvas')?.style.opacity === '1',
  };
}

it('keeps the picture of a file opened again while its earlier attempt closes', async () => {
  const lib = localLibraryFixture();
  let finishClosing!: () => void;
  const closed = new Promise<void>((resolve) => {
    finishClosing = resolve;
  });
  const acquire = vi.mocked(lib.host.open).getMockImplementation()!;
  vi.mocked(lib.host.open).mockImplementationOnce(async (...args) => {
    const handle = await acquire(...args);
    return {
      ...handle,
      close: async () => {
        await closed;
        await handle.close();
      },
    };
  });
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  const key = workspaceViewIdentity(lib.ref.workspaceId, lib.ref).key;
  const first = placeholder(key);
  // Left before its canvas painted.
  const opened = await service.open(lib.ref, new AbortController().signal);
  first.detach();
  const closing = opened.close();

  const loadingSurface = placeholder(key);
  const reopening = service.open(lib.ref, new AbortController().signal);
  await settle();
  finishClosing();
  await closing;
  const again = await reopening;
  await settle();
  expect(loadingSurface.showsPicture()).toBe(true);
  const loads = load.mock.calls.length;

  loadingSurface.detach();
  const editor = placeholder(key);
  expect(editor.showsPicture()).toBe(true);
  await settle();
  expect(load).toHaveBeenCalledTimes(loads);
  await again.close();
});
