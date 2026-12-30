import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  attachSceneMirrorPreview,
  confirmSceneMirrorPage,
} from '@/features/editor/core/render-mirror/sceneMirrorPreview';

const { show, teardown, read } = vi.hoisted(() => ({
  show: vi.fn(),
  teardown: vi.fn(),
  read: vi.fn(),
}));
vi.mock('@/features/editor/core/render-core/loadSceneMirrorViewer', () => ({
  loadSceneMirrorViewer: async () => ({
    show,
    teardown,
    applyDeltas: () => 0,
    setBackground: () => {},
  }),
}));
vi.mock('@/features/editor/core/render-mirror/sceneMirrorStore', () => ({
  whenSceneMirrorStore: async () => ({ read, readStill: async () => null }),
}));

const base = { x: -180, y: 35, scale: 0.5 };
const moved = { x: 40, y: -70, scale: 1.25 };
const kept = {
  pageId: 'p',
  firstPage: true,
  frame: { x: 0, y: 0, width: 1200, height: 800 },
  recording: {
    wireVersion: 12,
    bulk: new Uint8Array([1]),
    deltas: [],
    fonts: [],
    assets: [],
    background: null,
    byteLength: 1,
  },
};
let detach: () => void;
let resize: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  read.mockResolvedValue(kept);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  detach();
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function attach(left = 0, width = 1200) {
  const box = document.createElement('div');
  box.getBoundingClientRect = () => new DOMRect(left, 48, width, 752);
  detach = attachSceneMirrorPreview('key', box, () => ({
    pageId: 'p',
    cameras: { p: base },
  }));
  return box.querySelector('canvas')!;
}

it.each([
  [0, 1200],
  [276, 924],
  [368, 832],
  [190, 1400],
])(
  'tracks Main in surface coordinates with pane left %i and width %i',
  async (left, width) => {
    const canvas = attach(left, width);
    await vi.advanceTimersByTimeAsync(0);
    expect(show).toHaveBeenCalledWith({ x: -360, y: 70, scale: 0.5 });
    confirmSceneMirrorPage('key', 'p', base);
    expect(canvas.style.transform).toBe('');
    expect(parseFloat(canvas.style.left) + left).toBe(0);
    expect(parseFloat(canvas.style.top) + 48).toBe(0);
    confirmSceneMirrorPage('other', 'p', moved);
    expect(canvas.style.transform).toBe('');
    confirmSceneMirrorPage('key', 'p', moved);
    // World (400, 200) was at (20, 135). It must now be at (540, 180).
    expect(canvas.style.transform).toBe(
      'translate(490px, -157.5px) scale(2.5)',
    );
    expect(canvas.style.transformOrigin).toMatch(/^0(px)? 0(px)?$/);
    confirmSceneMirrorPage('key', 'p', { ...base, x: -182 });
    expect(canvas.style.transform).toMatch(
      /^translate\(-2px(, 0px)?\) scale\(1\)$/,
    );
    confirmSceneMirrorPage('key', 'p', base);
    expect(canvas.style.transform).toBe('');
    expect(show).toHaveBeenCalledOnce();
  },
);
it('uses a move during the store read on the first draw and rebases on resize', async () => {
  const canvas = attach();
  confirmSceneMirrorPage('key', 'p', moved);
  await vi.advanceTimersByTimeAsync(0);
  expect(show).toHaveBeenCalledWith({ x: 32, y: -56, scale: 1.25 });
  expect(canvas.style.transform).toBe('');
  confirmSceneMirrorPage('key', 'p', base);
  show.mockImplementationOnce(() => expect(canvas.style.transform).toBe(''));
  resize();
  expect(show).toHaveBeenLastCalledWith({ x: -360, y: 70, scale: 0.5 });
  expect(canvas.style.transform).toBe('');
});
it('shows the recorded canvas colour wherever a pan uncovers it', async () => {
  read.mockResolvedValue({
    ...kept,
    recording: { ...kept.recording, background: [0x0b0c10, 0x222222, 0] },
  });
  const box = attach().parentElement!;
  await vi.advanceTimersByTimeAsync(0);
  confirmSceneMirrorPage('key', 'p', { ...base, x: base.x + 300 });
  expect(box.style.backgroundColor).toBe('rgb(11, 12, 16)');
});
it('retires a different page and ignores later motion after disposal', async () => {
  const canvas = attach();
  await vi.advanceTimersByTimeAsync(0);
  confirmSceneMirrorPage('key', 'p', base);
  confirmSceneMirrorPage('key', 'other', moved);
  expect(teardown).toHaveBeenCalledOnce();
  expect(canvas.parentNode).toBeNull();
  confirmSceneMirrorPage('key', 'p', moved);
  expect(canvas.style.transform).toBe('');
  expect(show).toHaveBeenCalledOnce();
});
