// apps/web/src/features/ai-preview/render/groupBMirror.ts
import { Sprite, Container, Application, Texture } from 'pixi.js';

export interface MakeMirrorInput {
  app: Application;
  realShapeContainer: Container;
  /** If provided, the mirror's position is set in LOCAL coords relative to this container. */
  parentContainer?: Container;
}

// Map<mirror wrapper, texture> so dispose can release the right texture per mirror.
const mirrorTextures = new WeakMap<Container, Texture>();

export function makeMirrorSprite(input: MakeMirrorInput): Container {
  const wrapper = new Container();
  wrapper.label = 'ai-preview-mirror';
  const texture: Texture = input.app.renderer.extract.texture({ target: input.realShapeContainer });
  const sprite = new Sprite(texture);
  if (input.parentContainer) {
    // Compute local coords: realWorld - parentWorld
    const realWorld = input.realShapeContainer.getGlobalPosition();
    const parentWorld = input.parentContainer.getGlobalPosition();
    wrapper.position.set(realWorld.x - parentWorld.x, realWorld.y - parentWorld.y);
  } else {
    // Position the wrapper to match the real shape's current world position.
    const worldPos = input.realShapeContainer.getGlobalPosition();
    wrapper.position.set(worldPos.x, worldPos.y);
  }
  wrapper.rotation = input.realShapeContainer.rotation;
  wrapper.addChild(sprite);
  mirrorTextures.set(wrapper, texture);
  return wrapper;
}

/** Dispose a mirror created by `makeMirrorSprite` — releases the GPU texture
 *  before destroying the container. Always use this instead of bare `container.destroy()`. */
export function disposeMirror(container: Container): void {
  const texture = mirrorTextures.get(container);
  if (texture) {
    // destroy(true) frees the underlying texture source too.
    texture.destroy(true);
    mirrorTextures.delete(container);
  }
  container.destroy({ children: true });
}
