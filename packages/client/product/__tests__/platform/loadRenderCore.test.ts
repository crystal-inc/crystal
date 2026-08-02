import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installClientHost,
  type WebRenderCoreHostV1,
} from '@/platform';
import {
  loadRenderCore,
  type RenderCoreCallbacks,
} from '@/features/editor/core/engine/renderCore/loadRenderCore';

let cleanup: (() => void) | undefined;

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
});

const requiredCapabilities = {
  navigation: {
    currentPath: () => '/',
    push: () => {},
    back: () => {},
    forward: () => {},
    subscribe: () => () => {},
  },
  files: { save: async () => 'saved' as const },
  configureViewport: () => () => {},
  detachedRenderer: {
    createSession(): never {
      throw new Error('detached renderer is not used by this test');
    },
  },
};

describe('loadRenderCore', () => {
  it('forwards the exact canvas and callback objects through the installed host', async () => {
    const canvas = {} as HTMLCanvasElement;
    const callbacks: RenderCoreCallbacks = {
      onContextLost: vi.fn(),
      onContextRestored: vi.fn(),
    };
    const loaded = {} as WebRenderCoreHostV1;
    const load = vi.fn(async () => loaded);
    cleanup = installClientHost({
      ...requiredCapabilities,
      renderer: { kind: 'wasm', load },
    });

    await expect(loadRenderCore(canvas, callbacks)).resolves.toBe(loaded);
    expect(load).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledWith(canvas, callbacks);
  });

  it('refuses the native branch without creating the visible renderer host', async () => {
    const createHost = vi.fn(() => {
      throw new Error('visible renderer must not be created');
    });
    cleanup = installClientHost({
      ...requiredCapabilities,
      renderer: {
        kind: 'native',
        createHost,
      },
    });

    await expect(loadRenderCore({} as HTMLCanvasElement)).rejects.toThrow(
      'Web render-core loading is unavailable on the native host',
    );
    expect(createHost).not.toHaveBeenCalled();
  });
});
