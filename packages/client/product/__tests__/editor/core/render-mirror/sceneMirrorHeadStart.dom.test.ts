import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachSceneMirrorPreview,
  sceneMirrorHeadStart,
  type SceneMirrorOpening,
} from '@/features/editor/core/render-mirror/sceneMirrorPreview';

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

describe('scene mirror head start', () => {
  let detach: () => void;
  let hidden = false;
  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    detach = attachSceneMirrorPreview(
      'file',
      document.createElement('div'),
      () => ({
        pageId: 'page',
        cameras: { page: { x: 0, y: 0, scale: 1 } },
      }),
    );
  });
  afterEach(() => {
    detach();
    vi.runAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const withoutCamera: Array<SceneMirrorOpening | null> = [
    null,
    { pageId: undefined, cameras: {} },
    { pageId: 'other', cameras: { page: { x: 0, y: 0, scale: 1 } } },
  ];
  it.each(withoutCamera)(
    'does not wait for storage without a usable camera (%o)',
    async (opening) => {
      detach();
      store.mockClear();
      detach = attachSceneMirrorPreview(
        'absent',
        document.createElement('div'),
        () => opening,
      );
      const done = vi.fn();
      void sceneMirrorHeadStart('absent').then(done);
      await vi.advanceTimersByTimeAsync(0);
      expect(store).not.toHaveBeenCalled();
      expect(done).toHaveBeenCalledOnce();
    },
  );

  it('preserves the hosted presentation wait through both RAFs and a task', async () => {
    detach();
    store.mockResolvedValueOnce({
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
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      frames.push(cb),
    );
    detach = attachSceneMirrorPreview(
      'visible',
      document.createElement('div'),
      () => ({
        pageId: 'page',
        cameras: { page: { x: 0, y: 0, scale: 1 } },
      }),
    );
    const done = vi.fn();
    void sceneMirrorHeadStart('visible').then(done);
    await vi.advanceTimersByTimeAsync(0);
    expect(show).toHaveBeenCalledOnce();
    expect(done).not.toHaveBeenCalled();
    frames.shift()!(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
    frames.shift()!(0);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledOnce();
    expect(frames).toHaveLength(0);
  });

  it('lets a hidden file open without waiting for the picture', async () => {
    hidden = true;
    await sceneMirrorHeadStart('file');
    expect(vi.getTimerCount()).toBe(0);
  });
  it('releases the wait when hidden, without disabling a later visible wait', async () => {
    const done = vi.fn();
    const pending = sceneMirrorHeadStart('file').then(done);
    await vi.advanceTimersByTimeAsync(50);
    expect(done).not.toHaveBeenCalled();
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await pending;
    expect(vi.getTimerCount()).toBe(0);
    hidden = false;
    const visible = sceneMirrorHeadStart('file').then(done);
    await vi.advanceTimersByTimeAsync(1499);
    expect(done).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await visible;
    expect(done).toHaveBeenCalledTimes(2);
  });
  it.each([
    { wait: 'already ended by its budget', budgetMs: 1500 },
    { wait: 'still pending', budgetMs: 10_000 },
  ])(
    'settles without the document when the wait is $wait',
    async ({ budgetMs }) => {
      const rejected = vi.fn();
      process.on('unhandledRejection', rejected);
      try {
        const done = vi.fn();
        void sceneMirrorHeadStart('file', budgetMs).then(done);
        await vi.advanceTimersByTimeAsync(1500);
        // Releasing the picture settles its readiness.
        detach();
        vi.stubGlobal('document', undefined);
        await vi.advanceTimersByTimeAsync(3000);
        expect(rejected).not.toHaveBeenCalled();
        expect(done).toHaveBeenCalledTimes(1);
      } finally {
        process.off('unhandledRejection', rejected);
      }
    },
  );
});
