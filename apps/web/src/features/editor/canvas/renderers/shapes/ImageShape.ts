import { Assets, Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { DisplayObjectEntry } from '../NodeRegistry';
import { applyEffects } from '../applyEffects';
import { drawRoundedRect, drawRectFillsAndStrokes, setupContainer, updateContainer } from './drawStyles';

function drawPlaceholder(graphics: Graphics, node: BaseNode): void {
  graphics.clear();
  const { width, height } = node.components.transform;
  const cr = node.components.cornerRadius?.cornerRadius ?? 0;

  drawRoundedRect(graphics, 0, 0, width, height, cr);
  graphics.fill({ color: '#E8E8E8' });

  const cx = width / 2;
  const cy = height / 2;
  const iconSize = Math.min(width, height) * 0.25;

  if (iconSize > 4) {
    graphics.rect(cx - iconSize, cy - iconSize * 0.75, iconSize * 2, iconSize * 1.5);
    graphics.stroke({ color: '#AAAAAA', width: 1.5 });

    graphics.moveTo(cx - iconSize * 0.6, cy + iconSize * 0.4);
    graphics.lineTo(cx - iconSize * 0.1, cy - iconSize * 0.1);
    graphics.lineTo(cx + iconSize * 0.3, cy + iconSize * 0.1);
    graphics.lineTo(cx + iconSize * 0.6, cy - iconSize * 0.2);
    graphics.lineTo(cx + iconSize * 0.6, cy + iconSize * 0.4);
    graphics.lineTo(cx - iconSize * 0.6, cy + iconSize * 0.4);
    graphics.fill({ color: '#CCCCCC' });

    graphics.circle(cx - iconSize * 0.3, cy - iconSize * 0.25, iconSize * 0.15);
    graphics.fill({ color: '#CCCCCC' });
  }
}

function fitSprite(sprite: Sprite, node: BaseNode): void {
  const { width, height } = node.components.transform;
  const fit = node.components.image!.fit;
  const texW = sprite.texture.width;
  const texH = sprite.texture.height;

  if (fit === 'fill') {
    sprite.width = width;
    sprite.height = height;
    sprite.position.set(0, 0);
  } else if (fit === 'contain') {
    const scale = Math.min(width / texW, height / texH);
    sprite.width = texW * scale;
    sprite.height = texH * scale;
    sprite.position.set((width - sprite.width) / 2, (height - sprite.height) / 2);
  } else if (fit === 'cover') {
    const scale = Math.max(width / texW, height / texH);
    sprite.width = texW * scale;
    sprite.height = texH * scale;
    sprite.position.set((width - sprite.width) / 2, (height - sprite.height) / 2);
  }
}

function needsMask(node: BaseNode): boolean {
  const cr = node.components.cornerRadius?.cornerRadius ?? 0;
  const hasRadius = Array.isArray(cr) ? cr.some((r) => r > 0) : cr > 0;
  return hasRadius || node.components.image!.fit === 'cover';
}

function updateMask(entry: DisplayObjectEntry, node: BaseNode): void {
  if (!needsMask(node)) {
    if (entry.mask) {
      entry.displayObject.mask = null;
      entry.mask.destroy();
      entry.mask = undefined;
    }
    return;
  }

  if (!entry.mask) {
    entry.mask = new Graphics();
    entry.displayObject.addChild(entry.mask);
  }

  const { width, height } = node.components.transform;
  const cr = node.components.cornerRadius?.cornerRadius ?? 0;
  entry.mask.clear();
  drawRoundedRect(entry.mask, 0, 0, width, height, cr);
  entry.mask.fill({ color: 0xffffff });
  entry.displayObject.mask = entry.mask;
}

function loadTexture(entry: DisplayObjectEntry, node: BaseNode, src: string): void {
  const { displayObject, graphics } = entry;

  entry.loadingState = 'loading';
  entry.loadedSrc = src;

  if (graphics) {
    graphics.clear();
    const { width, height } = node.components.transform;
    const cr = node.components.cornerRadius?.cornerRadius ?? 0;
    drawRoundedRect(graphics, 0, 0, width, height, cr);
    graphics.fill({ color: '#E8E8E8' });
    graphics.visible = true;
  }

  Assets.load(src)
    .then((texture: Texture) => {
      if (entry.loadedSrc !== src) {
        Assets.unload(src);
        return;
      }

      entry.loadingState = 'loaded';

      if (entry.sprite) {
        entry.sprite.destroy();
      }

      const sprite = new Sprite(texture);
      fitSprite(sprite, node);
      displayObject.addChild(sprite);
      entry.sprite = sprite;

      if (graphics) {
        drawRectFillsAndStrokes(graphics, node);
      }

      updateMask(entry, node);
    })
    .catch(() => {
      if (entry.loadedSrc !== src) return;
      entry.loadingState = 'error';

      if (graphics) {
        graphics.clear();
        const { width, height } = node.components.transform;
        const cr = node.components.cornerRadius?.cornerRadius ?? 0;
        drawRoundedRect(graphics, 0, 0, width, height, cr);
        graphics.fill({ color: '#E8E8E8' });

        const cx = width / 2;
        const cy = height / 2;
        const s = Math.min(width, height) * 0.15;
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
  entry.loadedSrc = undefined;
  if (src && entry.loadingState === 'loaded') {
    Assets.unload(src);
  }
}

export function createImage(node: BaseNode): DisplayObjectEntry {
  const container = new Container();
  setupContainer(container, node);

  const graphics = new Graphics();
  drawPlaceholder(graphics, node);
  container.addChild(graphics);
  applyEffects(container, node.components.effects?.effects ?? [], node);

  const entry: DisplayObjectEntry = {
    displayObject: container,
    type: 'image',
    parentId: node.parentId,
    graphics,
    loadingState: undefined,
    loadedSrc: undefined,
  };

  const src = node.components.image!.src;
  if (src) {
    loadTexture(entry, node, src);
  }

  return entry;
}

export function updateImage(entry: DisplayObjectEntry, node: BaseNode): void {
  const { displayObject, graphics } = entry;
  updateContainer(displayObject, node);
  applyEffects(displayObject, node.components.effects?.effects ?? [], node);

  const src = node.components.image!.src;

  if (src && src !== entry.loadedSrc) {
    if (entry.loadedSrc && entry.loadingState === 'loaded') {
      Assets.unload(entry.loadedSrc);
    }
    if (entry.sprite) {
      entry.sprite.destroy();
      entry.sprite = undefined;
    }
    if (graphics) {
      drawPlaceholder(graphics, node);
      graphics.visible = true;
    }
    loadTexture(entry, node, src);
  } else if (!src) {
    if (entry.sprite) {
      entry.sprite.destroy();
      entry.sprite = undefined;
      entry.loadedSrc = undefined;
      entry.loadingState = undefined;
    }
    if (graphics) {
      drawPlaceholder(graphics, node);
      graphics.visible = true;
    }
  } else if (entry.loadingState === 'loaded' && entry.sprite) {
    fitSprite(entry.sprite, node);
    if (graphics) drawRectFillsAndStrokes(graphics, node);
    updateMask(entry, node);
  } else if (entry.loadingState !== 'loading' && graphics) {
    drawPlaceholder(graphics, node);
  }
}
