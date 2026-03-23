import { Assets, Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { ImageNode } from '@/types/nodes/node';
import type { DisplayObjectEntry } from '../NodeRegistry';

function drawPlaceholder(graphics: Graphics, width: number, height: number): void {
  graphics.clear();
  graphics.rect(0, 0, width, height);
  graphics.fill({ color: '#E8E8E8' });

  // Draw a simple image icon in the center
  const cx = width / 2;
  const cy = height / 2;
  const iconSize = Math.min(width, height) * 0.25;

  if (iconSize > 4) {
    // Frame of the icon
    graphics.rect(cx - iconSize, cy - iconSize * 0.75, iconSize * 2, iconSize * 1.5);
    graphics.stroke({ color: '#AAAAAA', width: 1.5 });

    // Mountain shape inside
    graphics.moveTo(cx - iconSize * 0.6, cy + iconSize * 0.4);
    graphics.lineTo(cx - iconSize * 0.1, cy - iconSize * 0.1);
    graphics.lineTo(cx + iconSize * 0.3, cy + iconSize * 0.1);
    graphics.lineTo(cx + iconSize * 0.6, cy - iconSize * 0.2);
    graphics.lineTo(cx + iconSize * 0.6, cy + iconSize * 0.4);
    graphics.lineTo(cx - iconSize * 0.6, cy + iconSize * 0.4);
    graphics.fill({ color: '#CCCCCC' });

    // Sun circle
    graphics.circle(cx - iconSize * 0.3, cy - iconSize * 0.25, iconSize * 0.15);
    graphics.fill({ color: '#CCCCCC' });
  }
}

function fitSprite(sprite: Sprite, node: ImageNode): void {
  const { width, height, properties } = node;
  const texW = sprite.texture.width;
  const texH = sprite.texture.height;

  if (properties.fit === 'fill') {
    sprite.width = width;
    sprite.height = height;
    sprite.position.set(0, 0);
  } else if (properties.fit === 'contain') {
    const scale = Math.min(width / texW, height / texH);
    sprite.width = texW * scale;
    sprite.height = texH * scale;
    sprite.position.set((width - sprite.width) / 2, (height - sprite.height) / 2);
  } else if (properties.fit === 'cover') {
    const scale = Math.max(width / texW, height / texH);
    sprite.width = texW * scale;
    sprite.height = texH * scale;
    sprite.position.set((width - sprite.width) / 2, (height - sprite.height) / 2);
  }
}

function loadTexture(entry: DisplayObjectEntry, node: ImageNode, src: string): void {
  const { displayObject, graphics } = entry;

  entry.loadingState = 'loading';
  entry.loadedSrc = src;

  // Show skeleton while loading
  if (graphics) {
    graphics.clear();
    graphics.rect(0, 0, node.width, node.height);
    graphics.fill({ color: '#E8E8E8' });
    graphics.visible = true;
  }

  Assets.load(src)
    .then((texture: Texture) => {
      // Check the entry still corresponds to the same src (might have changed)
      if (entry.loadedSrc !== src) {
        Assets.unload(src);
        return;
      }

      entry.loadingState = 'loaded';

      if (graphics) graphics.visible = false;

      if (entry.sprite) {
        entry.sprite.destroy();
      }

      const sprite = new Sprite(texture);
      fitSprite(sprite, node);
      displayObject.addChild(sprite);
      entry.sprite = sprite;
    })
    .catch(() => {
      if (entry.loadedSrc !== src) return;
      entry.loadingState = 'error';

      if (graphics) {
        graphics.clear();
        graphics.rect(0, 0, node.width, node.height);
        graphics.fill({ color: '#E8E8E8' });
        // Draw an X
        const cx = node.width / 2;
        const cy = node.height / 2;
        const s = Math.min(node.width, node.height) * 0.15;
        if (s > 2) {
          graphics.moveTo(cx - s, cy - s);
          graphics.lineTo(cx + s, cy + s);
          graphics.moveTo(cx + s, cy - s);
          graphics.lineTo(cx - s, cy + s);
          graphics.stroke({ color: '#AAAAAA', width: 2 });
        }
        graphics.visible = true;
      }
    });
}

export function destroyImage(entry: DisplayObjectEntry): void {
  const src = entry.loadedSrc;
  // Invalidate so any in-flight Assets.load() promise sees a mismatch and aborts
  entry.loadedSrc = undefined;
  if (src && entry.loadingState === 'loaded') {
    Assets.unload(src);
  }
}

export function createImage(node: ImageNode): DisplayObjectEntry {
  const container = new Container();
  container.label = node.id;
  container.position.set(node.x, node.y);
  container.rotation = (node.rotation * Math.PI) / 180;
  container.alpha = node.opacity;
  container.visible = node.visible;

  const graphics = new Graphics();
  drawPlaceholder(graphics, node.width, node.height);
  container.addChild(graphics);

  const entry: DisplayObjectEntry = {
    displayObject: container,
    type: 'image',
    parentId: node.parentId,
    graphics,
    loadingState: undefined,
    loadedSrc: undefined,
  };

  if (node.properties.src) {
    loadTexture(entry, node, node.properties.src);
  }

  return entry;
}

export function updateImage(entry: DisplayObjectEntry, node: ImageNode): void {
  const { displayObject, graphics } = entry;
  displayObject.position.set(node.x, node.y);
  displayObject.rotation = (node.rotation * Math.PI) / 180;
  displayObject.alpha = node.opacity;
  displayObject.visible = node.visible;

  const src = node.properties.src;

  if (src && src !== entry.loadedSrc) {
    // Unload old texture from Pixi cache before loading new one
    if (entry.loadedSrc && entry.loadingState === 'loaded') {
      Assets.unload(entry.loadedSrc);
    }
    // Destroy old sprite if any
    if (entry.sprite) {
      entry.sprite.destroy();
      entry.sprite = undefined;
    }
    if (graphics) {
      drawPlaceholder(graphics, node.width, node.height);
      graphics.visible = true;
    }
    loadTexture(entry, node, src);
  } else if (!src) {
    // No src — show placeholder
    if (entry.sprite) {
      entry.sprite.destroy();
      entry.sprite = undefined;
      entry.loadedSrc = undefined;
      entry.loadingState = undefined;
    }
    if (graphics) {
      drawPlaceholder(graphics, node.width, node.height);
      graphics.visible = true;
    }
  } else if (entry.loadingState === 'loaded' && entry.sprite) {
    // Src unchanged, but dimensions may have changed
    fitSprite(entry.sprite, node);
  } else if (entry.loadingState !== 'loading' && graphics) {
    // Redraw placeholder with new size (e.g. resize while no src)
    drawPlaceholder(graphics, node.width, node.height);
  }
}
