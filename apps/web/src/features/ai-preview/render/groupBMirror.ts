// apps/web/src/features/ai-preview/render/groupBMirror.ts
import { Sprite, Container, Application, Texture } from 'pixi.js';

export interface MakeMirrorInput {
  app: Application;
  realShapeContainer: Container;
}

export function makeMirrorSprite(input: MakeMirrorInput): Container {
  const wrapper = new Container();
  wrapper.label = 'ai-preview-mirror';
  const texture: Texture = input.app.renderer.extract.texture({ target: input.realShapeContainer });
  const sprite = new Sprite(texture);
  // Position the wrapper to match the real shape's current world position.
  const worldPos = input.realShapeContainer.getGlobalPosition();
  wrapper.position.set(worldPos.x, worldPos.y);
  wrapper.rotation = input.realShapeContainer.rotation;
  wrapper.addChild(sprite);
  return wrapper;
}
