import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { attachSceneMirrorPreview } from '@/features/editor/core/render-mirror/sceneMirrorPreview';
import { localLibraryFixture } from './_library';

const { store, show } = vi.hoisted(() => ({
  store: vi.fn<() => Promise<unknown>>(() => new Promise(() => {})),
  show: vi.fn(),
}));
vi.mock('@/features/editor/core/render-core/loadSceneMirrorViewer', () => ({
  loadSceneMirrorViewer: async () => ({
    show,
    teardown() {},
    applyDeltas: async () => 0,
  }),
}));
vi.mock('@/features/editor/core/render-mirror/sceneMirrorStore', () => ({
  whenSceneMirrorStore: store,
}));

let detach: () => void;
beforeEach(() => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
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
  detach();
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fixture() {
  const lib = localLibraryFixture();
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  const key = workspaceViewIdentity(lib.ref.workspaceId, lib.ref).key;
  detach = attachSceneMirrorPreview(key, document.createElement('div'), () => ({
    pageId: 'page',
    cameras: { page: { x: 0, y: 0, scale: 1 } },
  }));
  return { lib, service };
}

it('opens and reopens an admitted journal while its visible preview store is stalled', async () => {
  const { lib, service } = fixture();
  for (const attempt of [1, 2]) {
    const pending = service.open(lib.ref, new AbortController().signal);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(lib.journal.load).toHaveBeenCalledTimes(attempt);
    const opened = await pending;
    await opened.close();
  }
  expect(lib.close).toHaveBeenCalledTimes(2);
});

it('keeps a second lease if the original opener is cancelled during replay', async () => {
  const { lib, service } = fixture();
  const load = lib.journal.load;
  let resume!: () => void;
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const read = vi.mocked(load).getMockImplementation()!;
  vi.mocked(load).mockImplementationOnce(async (stream) => {
    await gate;
    return read(stream);
  });
  const controller = new AbortController();
  const opening = service.open(lib.ref, controller.signal);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  expect(load).toHaveBeenCalledOnce();
  const second = service.open(lib.ref, new AbortController().signal);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const closed = expect(opening).rejects.toMatchObject({ name: 'AbortError' });
  controller.abort();
  resume();
  await closed;
  const view = await second;
  expect(view.doc.getPages()).toHaveLength(1);
  expect(load).toHaveBeenCalledOnce();
  expect(lib.close).not.toHaveBeenCalled();
  await view.close();
  expect(lib.close).toHaveBeenCalledOnce();
});

it('finishes a warm local load without waiting for the preview compositor', async () => {
  store.mockResolvedValueOnce({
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
  });
  const raf = vi.fn(() => 1);
  vi.stubGlobal('requestAnimationFrame', raf);
  const { lib, service } = fixture();
  const pending = service.open(lib.ref, new AbortController().signal);
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  expect(show).toHaveBeenCalledOnce();
  expect(raf).toHaveBeenCalled();
  expect(lib.journal.load).toHaveBeenCalledOnce();
  const opened = await pending;
  await opened.close();
});
