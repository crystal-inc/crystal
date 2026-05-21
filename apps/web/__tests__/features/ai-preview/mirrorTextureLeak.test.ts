import { describe, it, expect, vi } from 'vitest';
import { Container, Sprite } from 'pixi.js';
import { makeMirrorSprite, disposeMirror } from '../../../src/features/ai-preview/render/groupBMirror';

describe('groupBMirror — texture lifecycle', () => {
  it('disposeMirror releases the texture associated with a mirror', () => {
    const texture = { destroy: vi.fn() } as never;
    const fakeApp = {
      renderer: { extract: { texture: () => texture } },
    } as never;
    const realShape = new Container();
    realShape.position.set(0, 0);
    const wrapper = makeMirrorSprite({ app: fakeApp, realShapeContainer: realShape });
    expect(wrapper).toBeInstanceOf(Container);
    disposeMirror(wrapper);
    expect(texture.destroy).toHaveBeenCalledWith(true);
  });

  it('disposeMirror on a non-mirror container is safe (no throw)', () => {
    const c = new Container();
    expect(() => disposeMirror(c)).not.toThrow();
  });
});
