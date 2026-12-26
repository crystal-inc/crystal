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
});
