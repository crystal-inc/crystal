import { describe, it, expect, beforeEach, vi } from 'vitest';

// CanvasKit's `initModule` doesn't run cleanly under Vitest's jsdom environment
// (it expects a real WASM-capable runtime). Mock the module — the loader's job
// is "coalesce + cache", not "actually initialize WASM", so a fake instance is
// sufficient to exercise the singleton + in-flight-coalescing behavior.
const fakeCanvasKit = { __mock: true } as never;

vi.mock('canvaskit-wasm', () => ({
  default: vi.fn(async () => fakeCanvasKit),
}));

describe('CanvasKit loader', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('returns null before load completes', async () => {
    const { getCanvasKit } = await import('../../../../src/shapes/text/canvaskit/loader');
    expect(getCanvasKit()).toBeNull();
  });

  it('coalesces concurrent + repeat calls into one instance', async () => {
    const { loadCanvasKit, getCanvasKit } = await import('../../../../src/shapes/text/canvaskit/loader');
    const [a, b] = await Promise.all([loadCanvasKit(), loadCanvasKit()]);
    expect(a).toBe(b);
    expect(getCanvasKit()).toBe(a);
  });
});
