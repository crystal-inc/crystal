import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';

// Mock pixi.js so the trait can run in the node test env without WebGL.
// Assets.load is the async seam we assert wakes the render loop.
// `vi.hoisted` so loadMock exists when the hoisted vi.mock factory runs.
const { loadMock } = vi.hoisted(() => ({ loadMock: vi.fn() }));
vi.mock('pixi.js', () => {
  class FakeSprite {
    texture: { width: number; height: number };
    width = 0;
    height = 0;
    position = { set: vi.fn() };
    constructor(texture: { width: number; height: number }) {
      this.texture = texture;
    }
    destroy = vi.fn();
  }
  return {
    Assets: { load: loadMock, unload: vi.fn() },
    Sprite: FakeSprite,
    Texture: class {},
    Container: class {},
    Graphics: class {},
  };
});

import { ImageLoader } from '../../src/traits/ImageLoader';

// Permissive graphics stub: every method is a chainable no-op; `visible` settable.
function makeGraphicsStub(): any {
  const g: any = new Proxy(
    {},
    {
      get: (_t, prop) => (prop === 'visible' ? true : () => g),
      set: () => true,
    },
  );
  return g;
}

function makeContainerStub(): any {
  return { addChild: vi.fn(), mask: null };
}

const node = {
  id: 'img1',
  type: 'image',
  name: 'Image',
  parentId: null,
  components: {
    transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    appearance: { opacity: 1, visible: true, locked: false },
    image: { src: 'http://example.test/photo.png', fit: 'cover' },
  },
} as unknown as BaseNode;

describe('ImageLoader async load wakes the render loop', () => {
  beforeEach(() => {
    loadMock.mockReset();
  });

  it('calls requestRender after the texture resolves (render-on-demand)', async () => {
    loadMock.mockResolvedValue({ width: 200, height: 160 });
    const requestRender = vi.fn();
    const loader = new ImageLoader(makeContainerStub(), makeGraphicsStub(), () => 'light', requestRender);

    loader.loadTexture(node, 'http://example.test/photo.png');
    // Not awoken synchronously — the wake must come from the async .then.
    expect(requestRender).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(requestRender).toHaveBeenCalledTimes(1));
  });

  it('calls requestRender after a load error so the error state paints', async () => {
    loadMock.mockRejectedValue(new Error('404'));
    const requestRender = vi.fn();
    const loader = new ImageLoader(makeContainerStub(), makeGraphicsStub(), () => 'light', requestRender);

    loader.loadTexture(node, 'http://example.test/photo.png');
    expect(requestRender).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(requestRender).toHaveBeenCalledTimes(1));
  });

  it('does not wake if the loader was destroyed before the texture arrived', async () => {
    loadMock.mockResolvedValue({ width: 200, height: 160 });
    const requestRender = vi.fn();
    const loader = new ImageLoader(makeContainerStub(), makeGraphicsStub(), () => 'light', requestRender);

    loader.loadTexture(node, 'http://example.test/photo.png');
    loader.destroy();

    await Promise.resolve();
    await Promise.resolve();
    expect(requestRender).not.toHaveBeenCalled();
  });
});
