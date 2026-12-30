import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  beginOpening,
  markOpening,
  OPENING_MILESTONES,
  resetOpeningProgressForTests,
} from '@/features/editor/core/opening/openingProgress';
import { attachSceneMirrorPreview } from '@/features/editor/core/render-mirror/sceneMirrorPreview';

const { read, load, show, teardown, applyDeltas } = vi.hoisted(() => ({
  read: vi.fn(),
  load: vi.fn(),
  show: vi.fn(),
  teardown: vi.fn(),
  applyDeltas: vi.fn(async () => 0),
}));
vi.mock('@/features/editor/core/render-core/loadSceneMirrorViewer', () => ({
  loadSceneMirrorViewer: load,
}));
vi.mock('@/features/editor/core/render-mirror/sceneMirrorStore', () => ({
  whenSceneMirrorStore: async () => ({ read, readStill: async () => null }),
}));

const stored = {
  pageId: 'page',
  firstPage: true,
  recording: {
    bulk: new Uint8Array([1]),
    fonts: [],
    assets: [],
    deltas: [],
    background: null,
    byteLength: 1,
    wireVersion: 12,
  },
};
const viewer = { show, teardown, applyDeltas };
let detach: () => void;
let resize: () => void;
const attach = () =>
  attachSceneMirrorPreview('file', document.createElement('div'), () => ({
    pageId: 'page',
    cameras: { page: { x: 0, y: 0, scale: 1 } },
  }));
function painted() {
  for (const mark of OPENING_MILESTONES) markOpening('file', mark);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        resize = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('requestAnimationFrame', () => 1);
  beginOpening('file');
  read.mockResolvedValue(stored);
  load.mockResolvedValue(viewer);
});
afterEach(() => {
  detach();
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetOpeningProgressForTests();
});
it('does not start a viewer for a read that lost the race to live paint', async () => {
  let finish!: (value: typeof stored) => void;
  read.mockReturnValueOnce(
    new Promise<typeof stored>((resolve) => {
      finish = resolve;
    }),
  );
  detach = attach();
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledOnce();
  painted();
  finish(stored);
  await vi.advanceTimersByTimeAsync(0);
  expect(load).not.toHaveBeenCalled();
});
it('cancels a pending module at live paint and refuses late replay', async () => {
  let finish!: (value: typeof viewer) => void;
  load.mockReturnValueOnce(
    new Promise<typeof viewer>((resolve) => {
      finish = resolve;
    }),
  );
  detach = attach();
  await vi.advanceTimersByTimeAsync(0);
  expect(load).toHaveBeenCalledOnce();
  painted();
  finish(viewer);
  await vi.advanceTimersByTimeAsync(0);
  expect(applyDeltas).not.toHaveBeenCalled();
  expect(load.mock.calls[0]?.[1]?.aborted).toBe(true);
  expect(teardown).toHaveBeenCalledOnce();
});
it('holds the shown bitmap through the transition without drawing after live paint', async () => {
  detach = attach();
  await vi.advanceTimersByTimeAsync(0);
  expect(show).toHaveBeenCalledOnce();
  painted();
  resize();
  expect(show).toHaveBeenCalledOnce();
  expect(teardown).not.toHaveBeenCalled();
  detach();
  expect(teardown).toHaveBeenCalledOnce();
  beginOpening('file');
  detach = attach();
  await vi.advanceTimersByTimeAsync(0);
  expect(load).toHaveBeenCalledTimes(2);
});
