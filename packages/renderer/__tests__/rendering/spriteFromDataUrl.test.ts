import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock pixi.js so the test doesn't need a GPU/canvas. `Texture.from` returns a
// sentinel and `Sprite` is constructible holding the texture it was built from.
// `vi.hoisted` so the spy exists when the hoisted `vi.mock` factory runs.
const { textureFrom } = vi.hoisted(() => ({
  textureFrom: vi.fn((url: string) => ({ __sentinelTexture: url })),
}));

vi.mock('pixi.js', () => {
  class Sprite {
    texture: unknown;
    constructor(texture: unknown) {
      this.texture = texture;
    }
  }
  const Texture = { from: textureFrom };
  return { Sprite, Texture };
});

import { Sprite } from 'pixi.js';
import { spriteFromDataUrl } from '../../src/rendering/helpers/spriteFromDataUrl';

describe('spriteFromDataUrl', () => {
  beforeEach(() => {
    textureFrom.mockReset();
    textureFrom.mockImplementation((url: string) => ({ __sentinelTexture: url }));
  });

  it('builds a Sprite from a non-empty data URL via Texture.from', () => {
    const url = 'data:image/png;base64,AAA';
    const sprite = spriteFromDataUrl(url);

    expect(sprite).toBeInstanceOf(Sprite);
    expect(textureFrom).toHaveBeenCalledWith(url);
    expect((sprite as Sprite).texture).toEqual({ __sentinelTexture: url });
  });

  it('returns null on empty input without calling Texture.from', () => {
    expect(spriteFromDataUrl('')).toBeNull();
    expect(textureFrom).not.toHaveBeenCalled();
  });

  it('returns null (does not propagate) when Texture.from throws', () => {
    textureFrom.mockImplementation(() => {
      throw new Error('bad texture');
    });

    expect(() => spriteFromDataUrl('data:image/png;base64,AAA')).not.toThrow();
    expect(spriteFromDataUrl('data:image/png;base64,AAA')).toBeNull();
  });
});
