import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  persistSceneStill,
  SCENE_STILL_SIDE,
} from '@/features/editor/core/render-mirror/persistSceneStill';
import type { StoredSceneStill } from '@/features/editor/core/render-mirror/sceneMirrorStore';

const frame = { x: 0, y: 48, width: 1200, height: 800 };
const pixels = new Uint8Array(6 * 4 * 4);

function fixture() {
  let documentChanged = () => {};
  let sceneChanged = () => {};
  let cameraChanged = () => {};
  const written: Array<StoredSceneStill | null> = [];
  const view = {
    camera: { x: 1, y: 2, scale: 0.5 },
    color: 0x0b0c10 as number | null,
    page: 'p1',
    settled: true,
  };
  const readScreenStill = vi.fn(
    async (): Promise<{
      width: number;
      height: number;
      pixels: Uint8Array;
    } | null> => ({ width: 6, height: 4, pixels }),
  );
  const release = persistSceneStill({
    readScreenStill,
    store: {
      writeStill: async (_key, still) => void written.push(still),
    },
    workspaceId: 'w1',
    subscribeDocument: (listener) => {
      documentChanged = listener;
      return () => {};
    },
    subscribeScene: (listener) => {
      sceneChanged = listener;
      return () => {};
    },
    subscribeCamera: (listener) => {
      cameraChanged = listener;
      return () => {};
    },
    camera: () => view.camera,
    pageId: () => view.page,
    openingPage: () => ({ id: 'p1', first: true }),
    frame: () => frame,
    canvasColor: () => view.color,
    isSettled: () => view.settled,
    now: () => 42,
    delayMs: 1000,
  });
  return {
    view,
    written,
    readScreenStill,
    release,
    changeDocument: () => documentChanged(),
    changeScene: () => sceneChanged(),
    changeCamera: () => cameraChanged(),
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('keeps the settled canvas with its camera once scene and camera rest', async () => {
  const canvas = fixture();
  canvas.changeScene();
  await vi.advanceTimersByTimeAsync(900);
  canvas.changeCamera();
  await vi.advanceTimersByTimeAsync(999);
  expect(canvas.readScreenStill).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(canvas.readScreenStill).toHaveBeenCalledExactlyOnceWith(
    SCENE_STILL_SIDE,
  );
  expect(canvas.written).toEqual([
    null,
    {
      pageId: 'p1',
      firstPage: true,
      savedAt: 42,
      camera: { x: 1, y: 2, scale: 0.5 },
      frame,
      canvasColor: 0x0b0c10,
      width: 6,
      height: 4,
      pixels,
    },
  ]);
  canvas.release();
  expect(canvas.written).toHaveLength(2);
});

it('drops a still overtaken by a change while it was read', async () => {
  const canvas = fixture();
  let answer!: (
    still: Awaited<ReturnType<typeof canvas.readScreenStill>>,
  ) => void;
  canvas.readScreenStill.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  canvas.changeScene();
  await vi.advanceTimersByTimeAsync(1000);
  canvas.changeCamera();
  answer({ width: 6, height: 4, pixels });
  await vi.advanceTimersByTimeAsync(0);
  expect(canvas.written).toEqual([null]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(canvas.written).toHaveLength(2);
  canvas.release();
});

it('waits out a gesture and keeps nothing of another page', async () => {
  const canvas = fixture();
  canvas.view.settled = false;
  canvas.changeScene();
  await vi.advanceTimersByTimeAsync(3000);
  expect(canvas.readScreenStill).not.toHaveBeenCalled();
  canvas.view.settled = true;
  canvas.view.page = 'p2';
  await vi.advanceTimersByTimeAsync(1000);
  expect(canvas.readScreenStill).not.toHaveBeenCalled();
  canvas.release();
});

it('keeps no still of a canvas that is being resized', async () => {
  const canvas = fixture();
  canvas.readScreenStill.mockResolvedValueOnce({ width: 6, height: 5, pixels });
  canvas.changeScene();
  await vi.advanceTimersByTimeAsync(1000);
  expect(canvas.written).toEqual([null]);
  canvas.release();
});

it('keeps no still of a canvas whose colour is not known', async () => {
  const canvas = fixture();
  canvas.view.color = null;
  canvas.changeScene();
  await vi.advanceTimersByTimeAsync(1000);
  expect(canvas.written).toEqual([null]);
  canvas.release();
});

it('takes the kept still away at the first change of its scene, once, and never for a camera', async () => {
  const canvas = fixture();
  canvas.changeCamera();
  expect(canvas.written).toEqual([]);
  canvas.changeScene();
  canvas.changeScene();
  expect(canvas.written).toEqual([null]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(canvas.written).toHaveLength(2);
  canvas.changeCamera();
  expect(canvas.written).toHaveLength(2);
  canvas.changeScene();
  expect(canvas.written).toHaveLength(3);
  expect(canvas.written[2]).toBeNull();
  // Nothing is taken on the way out, nor afterwards.
  canvas.release();
  await vi.advanceTimersByTimeAsync(5000);
  expect(canvas.readScreenStill).toHaveBeenCalledTimes(1);
  expect(canvas.written).toHaveLength(3);
});

it('leaves the still alone while another page is drawn, until the document changes there', async () => {
  const canvas = fixture();
  canvas.changeScene();
  await vi.advanceTimersByTimeAsync(1000);
  canvas.view.page = 'p2';
  canvas.changeScene();
  await vi.advanceTimersByTimeAsync(1000);
  expect(canvas.written).toHaveLength(2);
  // A component's main or a token can change the opening page from any other.
  canvas.changeDocument();
  canvas.changeDocument();
  expect(canvas.written.slice(2)).toEqual([null]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(canvas.readScreenStill).toHaveBeenCalledTimes(1);
  canvas.release();
});
