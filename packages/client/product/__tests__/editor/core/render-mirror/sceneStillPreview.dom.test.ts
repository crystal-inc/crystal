import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  attachSceneMirrorPreview,
  confirmSceneMirrorPage,
} from '@/features/editor/core/render-mirror/sceneMirrorPreview';
import type { StoredSceneStill } from '@/features/editor/core/render-mirror/sceneMirrorStore';

const { load, read, readStill } = vi.hoisted(() => ({
  load: vi.fn(),
  read: vi.fn(),
  readStill: vi.fn(),
}));
vi.mock('@/features/editor/core/render-core/loadSceneMirrorViewer', () => ({
  loadSceneMirrorViewer: load,
}));
vi.mock('@/features/editor/core/render-mirror/sceneMirrorStore', () => ({
  whenSceneMirrorStore: async () => ({ read, readStill }),
}));

const camera = { x: -180, y: 35, scale: 0.5 };
const still: StoredSceneStill = {
  pageId: 'p',
  firstPage: true,
  savedAt: 1,
  camera,
  frame: { x: 0, y: 48, width: 1200, height: 800 },
  canvasColor: 0x0b0c10,
  width: 3,
  height: 2,
  pixels: new Uint8Array(3 * 2 * 4).fill(9),
};
const recording = {
  wireVersion: 12,
  bulk: new Uint8Array([1]),
  deltas: [],
  fonts: [],
  assets: [],
  background: null,
  byteLength: 1,
};
const putImageData = vi.fn();
let getContext: ReturnType<typeof vi.spyOn>;
let detach = () => {};
let resize = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  readStill.mockResolvedValue(still);
  read.mockResolvedValue({
    pageId: 'p',
    firstPage: true,
    frame: still.frame,
    recording,
  });
  load.mockResolvedValue({
    show: vi.fn(),
    teardown: vi.fn(),
    applyDeltas: () => 0,
  });
  getContext = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(((kind: string) =>
      kind === '2d' ? { putImageData } : null) as never);
  vi.stubGlobal(
    'ImageData',
    class {
      readonly data: Uint8ClampedArray;
      readonly width: number;
      readonly height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    },
  );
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
  getContext.mockRestore();
});

function open(
  opening: { pageId: string | undefined } = { pageId: 'p' },
  cameras: Record<string, typeof camera> = { p: camera },
) {
  const box = document.createElement('div');
  box.getBoundingClientRect = () => new DOMRect(0, 48, 1200, 800);
  detach = attachSceneMirrorPreview('key', box, () => ({
    ...opening,
    cameras,
  }));
  return box.querySelector('canvas')!;
}

it('shows the kept still without reading the recording or starting a renderer', async () => {
  const canvas = open();
  await vi.advanceTimersByTimeAsync(0);
  expect(canvas.style.opacity).toBe('1');
  expect([canvas.width, canvas.height]).toEqual([3, 2]);
  expect(putImageData).toHaveBeenCalledOnce();
  expect(putImageData.mock.calls[0]![0]).toMatchObject({ width: 3, height: 2 });
  // Over the box the canvas had, whatever the still's own size.
  expect(canvas.style.width).toBe('1200px');
  expect(canvas.style.height).toBe('800px');
  expect(canvas.style.transform).toBe('');
  expect(read).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
});

it('keeps the still where Main shows the file, through a move and a resize', async () => {
  const canvas = open();
  await vi.advanceTimersByTimeAsync(0);
  confirmSceneMirrorPage('key', 'p', { x: 40, y: -70, scale: 1.25 });
  const moved = 'translate(490px, -157.5px) scale(2.5)';
  expect(canvas.style.transform).toBe(moved);
  resize();
  expect(canvas.style.transform).toBe(moved);
  expect(putImageData).toHaveBeenCalledOnce();
  confirmSceneMirrorPage('key', 'other', camera);
  expect(canvas.parentNode).toBeNull();
});

it('shows the canvas of a dark page wherever a pan uncovers it, until the still goes', async () => {
  const box = open().parentElement!;
  // Nothing of the placeholder is covered before there is a picture.
  expect(box.style.backgroundColor).toBe('');
  await vi.advanceTimersByTimeAsync(0);
  expect(box.style.backgroundColor).toBe('rgb(11, 12, 16)');
  confirmSceneMirrorPage('key', 'p', { ...camera, x: camera.x + 300 });
  expect(box.style.backgroundColor).toBe('rgb(11, 12, 16)');
  confirmSceneMirrorPage('key', 'other', camera);
  expect(box.style.backgroundColor).toBe('');
});

it('takes the colour of the canvas along to the placeholder that shows the still next', async () => {
  const loading = open().parentElement!;
  await vi.advanceTimersByTimeAsync(0);
  detach();
  expect(loading.style.backgroundColor).toBe('');
  const editor = open().parentElement!;
  expect(editor.style.backgroundColor).toBe('rgb(11, 12, 16)');
  expect(readStill).toHaveBeenCalledOnce();
});

it.each([
  ['another page', { ...still, pageId: 'q' }, 'p'],
  ['a page that was not the first', { ...still, firstPage: false }, undefined],
  // Since panned right: the still would leave the left of the canvas empty.
  [
    'a view it does not cover',
    { ...still, camera: { ...camera, x: -300 } },
    'p',
  ],
  [
    'a view far larger than it',
    { ...still, camera: { x: -30, y: 8, scale: 0.1 } },
    'p',
  ],
  ['no still', null, 'p'],
] as const)(
  'replays the recording instead of %s',
  async (_name, kept, pageId) => {
    readStill.mockResolvedValue(kept);
    open({ pageId }, { p: camera, q: camera });
    await vi.advanceTimersByTimeAsync(0);
    expect(putImageData).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledOnce();
  },
);
