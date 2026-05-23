import { describe, it, expect, beforeEach, vi } from 'vitest';

const fakeCanvasKit = { __mock: true } as unknown as object;

describe('CanvasKit loader', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.doUnmock('canvaskit-wasm');
    vi.doUnmock('canvaskit-wasm/bin/canvaskit.wasm?url');
  });

  it('returns null before load completes', async () => {
    vi.doMock('canvaskit-wasm/bin/canvaskit.wasm?url', () => ({ default: '/mock/canvaskit.wasm' }));
    const { getCanvasKit } = await import('../../../../src/shapes/text/canvaskit/loader');
    expect(getCanvasKit()).toBeNull();
  });

  it('coalesces concurrent + repeat calls into one instance', async () => {
    vi.doMock('canvaskit-wasm', () => ({ default: vi.fn(async () => fakeCanvasKit) }));
    vi.doMock('canvaskit-wasm/bin/canvaskit.wasm?url', () => ({ default: '/mock/canvaskit.wasm' }));
    const { loadCanvasKit, getCanvasKit } = await import('../../../../src/shapes/text/canvaskit/loader');
    const [a, b] = await Promise.all([loadCanvasKit(), loadCanvasKit()]);
    expect(a).toBe(b);
    expect(getCanvasKit()).toBe(a);
  });

  it('reuses cached instance on subsequent calls (does not re-init)', async () => {
    const init = vi.fn(async () => fakeCanvasKit);
    vi.doMock('canvaskit-wasm', () => ({ default: init }));
    vi.doMock('canvaskit-wasm/bin/canvaskit.wasm?url', () => ({ default: '/mock/canvaskit.wasm' }));
    const { loadCanvasKit } = await import('../../../../src/shapes/text/canvaskit/loader');
    await loadCanvasKit();
    await loadCanvasKit();
    await loadCanvasKit();
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('clears in-flight promise on init failure so a retry can succeed', async () => {
    const init = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(fakeCanvasKit);
    vi.doMock('canvaskit-wasm', () => ({ default: init }));
    vi.doMock('canvaskit-wasm/bin/canvaskit.wasm?url', () => ({ default: '/mock/canvaskit.wasm' }));
    const { loadCanvasKit, getCanvasKit } = await import('../../../../src/shapes/text/canvaskit/loader');
    await expect(loadCanvasKit()).rejects.toThrow('boom');
    expect(getCanvasKit()).toBeNull();
    await expect(loadCanvasKit()).resolves.toBe(fakeCanvasKit);
  });
});
