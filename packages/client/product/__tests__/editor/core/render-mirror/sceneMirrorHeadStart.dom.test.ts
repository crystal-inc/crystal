import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachSceneMirrorPreview,
  sceneMirrorHeadStart,
} from '@/features/editor/core/render-mirror/sceneMirrorPreview';

vi.mock('@/features/editor/core/render-mirror/sceneMirrorStore', () => ({
  whenSceneMirrorStore: () => new Promise(() => {}),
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
      () => null,
    );
  });
  afterEach(() => {
    detach();
    vi.runAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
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
