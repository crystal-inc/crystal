import { afterEach, expect, it, vi } from 'vitest';
import {
  requestEditor,
  warmEditorAfterPaint,
} from '@/features/editor/templates/loadEditor';

const loaded = vi.hoisted(() => vi.fn());
vi.mock('@/features/editor/templates/primary', () => {
  loaded();
  return { PrimaryLayout: () => null };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function useTestFrames() {
  const frames = new Map<number, FrameRequestCallback>();
  let ticket = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.set(++ticket, cb);
    return ticket;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  return async () => {
    const current = [...frames.values()];
    frames.clear();
    current.forEach((frame) => frame(0));
    await Promise.resolve();
  };
}

it('leaves a frame for Home before evaluating one editor part per frame', async () => {
  const frame = useTestFrames();
  const first = vi.fn(async () => {});
  const second = vi.fn(async () => {});
  const cancel = warmEditorAfterPaint([first, second]);
  await frame();
  expect(first).not.toHaveBeenCalled();
  await frame();
  expect(first).toHaveBeenCalledOnce();
  expect(second).not.toHaveBeenCalled();
  await frame();
  expect(second).toHaveBeenCalledOnce();
  cancel();
});

it('cancels the next part even when the current one outlives Home', async () => {
  const frame = useTestFrames();
  const next = vi.fn(async () => {});
  let finish!: () => void;
  const cancel = warmEditorAfterPaint([
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    next,
  ]);
  await frame();
  await frame();
  cancel();
  finish();
  await frame();
  await frame();
  expect(next).not.toHaveBeenCalled();
});

it('starts the complete import on intent without waiting for a frame or another part', async () => {
  const frame = useTestFrames();
  let resolve!: () => void;
  const cancel = warmEditorAfterPaint([
    () =>
      new Promise<void>((done) => {
        resolve = done;
      }),
  ]);
  await frame();
  await frame();
  expect(loaded).not.toHaveBeenCalled();
  requestEditor();
  await vi.dynamicImportSettled();
  expect(loaded).toHaveBeenCalledOnce();
  cancel();
  resolve();
});
