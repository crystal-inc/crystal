import { BlurFilter, Container, Graphics, type Filter } from 'pixi.js';
import type { BaseNode, Effect } from '@repo/engine/nodes';
import type { RGBA } from '@repo/engine';
import { rgbaToPixi } from '@repo/engine';
import { drawRoundedRect } from './helpers';

const res = window.devicePixelRatio ?? 1;

/**
 * Draw the node's shape silhouette filled with a solid color.
 * Matches the actual shape (corner radius, ellipse, per-corner radii).
 */
const BLACK: RGBA = { r: 0, g: 0, b: 0, a: 1 };
const WHITE: RGBA = { r: 1, g: 1, b: 1, a: 1 };

function drawShadowShape(g: Graphics, node: BaseNode, color: RGBA): void {
  g.clear();
  const { width: w, height: h } = node.components.transform;

  switch (node.type) {
    case 'ellipse': {
      const rx = w / 2;
      const ry = h / 2;
      g.ellipse(rx, ry, rx, ry);
      break;
    }
    case 'rect':
    case 'frame': {
      const cr = node.components.cornerRadius?.cornerRadius ?? 0;
      drawRoundedRect(g, 0, 0, w, h, cr);
      break;
    }
    default: {
      g.rect(0, 0, w, h);
      break;
    }
  }

  g.fill({ color: rgbaToPixi(color), alpha: color.a });
}

/** Cache key from visible effects + dimensions. */
function computeCacheKey(effects: Effect[], w: number, h: number): string {
  let key = `${w},${h}`;
  for (const e of effects) {
    if (!e.visible) continue;
    const c = e.color;
    const colorKey = c ? `${c.r},${c.g},${c.b},${c.a}` : '';
    key += `|${e.type},${e.radius},${colorKey},${e.offset?.x ?? 0},${e.offset?.y ?? 0},${e.spread ?? 0}`;
  }
  return key;
}

// Per-container cache — WeakMap so entries are GC'd when container is destroyed.
const cache = new WeakMap<
  Container,
  { key: string; shadowContainers: Container[]; blurFilters: Filter[] }
>();

/**
 * Apply effects (drop shadow, inner shadow, blur) to a Pixi container.
 *
 * Shadows are solid-color silhouettes of the node's shape, blurred with
 * Pixi's Gaussian BlurFilter. Cached — only rebuilds when effects change.
 */
export function applyEffects(
  container: Container,
  effects: Effect[],
  node: BaseNode,
): void {
  // Fast path: no effects at all
  if (effects.length === 0) {
    const prev = cache.get(container);
    if (prev && prev.key === '') return; // already clean
    if (prev) teardown(container, prev);
    cache.set(container, { key: '', shadowContainers: [], blurFilters: [] });
    return;
  }

  const { width, height } = node.components.transform;
  const key = computeCacheKey(effects, width, height);
  const prev = cache.get(container);
  if (prev && prev.key === key) return;

  // Teardown previous
  if (prev) teardown(container, prev);

  const visible = effects.filter((e) => e.visible);
  if (visible.length === 0) {
    cache.set(container, { key, shadowContainers: [], blurFilters: [] });
    return;
  }

  const shadowContainers: Container[] = [];
  const blurFilters: Filter[] = [];

  for (const effect of visible) {
    switch (effect.type) {
      case 'dropShadow': {
        const sc = createShadowContainer(effect, node);
        // Insert shadow before the main graphics so it renders behind the shape
        const gfxIndex = findGraphicsIndex(container);
        container.addChildAt(sc, gfxIndex >= 0 ? gfxIndex : 0);
        shadowContainers.push(sc);
        break;
      }
      case 'innerShadow': {
        // Inner shadow: draw shadow shape, mask it to the shape bounds,
        // offset inward. Uses the shape as a mask so shadow only shows inside.
        const sc = new Container();
        sc.label = '__shadow';

        const sg = new Graphics();
        drawShadowShape(sg, node, effect.color ?? BLACK);
        sg.position.set(effect.offset?.x ?? 0, effect.offset?.y ?? 0);
        sg.alpha = 0.5;
        sc.addChild(sg);

        // Mask: the shadow is only visible inside the shape
        const maskG = new Graphics();
        drawShadowShape(maskG, node, WHITE);
        sc.addChild(maskG);
        sc.mask = maskG;

        if (effect.radius > 0) {
          const blur = createBlur(effect.radius, effect.offset);
          sc.filters = [blur];
        }

        // Inner shadows go on top of the shape (they overlay inside)
        container.addChild(sc);
        shadowContainers.push(sc);
        break;
      }
      case 'blur':
      case 'backgroundBlur': {
        const quality = Math.min(8, Math.max(2, Math.ceil(effect.radius / 4)));
        const blur = new BlurFilter({
          strength: effect.radius,
          quality,
          resolution: res,
        });
        blur.padding = effect.radius * 4;
        blurFilters.push(blur);
        break;
      }
    }
  }

  container.filters = blurFilters.length > 0 ? blurFilters : null;
  cache.set(container, { key, shadowContainers, blurFilters });
}

function createShadowContainer(effect: Effect, node: BaseNode): Container {
  const sc = new Container();
  sc.label = '__shadow';
  const spread = effect.spread ?? 0;
  const { width, height } = node.components.transform;

  const sg = new Graphics();
  if (spread !== 0) {
    // Spread expands/shrinks the shadow shape relative to the original
    const spreadNode = {
      ...node,
      components: {
        ...node.components,
        transform: {
          ...node.components.transform,
          width: width + spread * 2,
          height: height + spread * 2,
        },
      },
    } as BaseNode;
    drawShadowShape(sg, spreadNode, effect.color ?? BLACK);
    sg.position.set((effect.offset?.x ?? 0) - spread, (effect.offset?.y ?? 0) - spread);
  } else {
    drawShadowShape(sg, node, effect.color ?? BLACK);
    sg.position.set(effect.offset?.x ?? 0, effect.offset?.y ?? 0);
  }
  sc.addChild(sg);

  if (effect.radius > 0) {
    const blur = createBlur(effect.radius, effect.offset, spread);
    sc.filters = [blur];
  }

  return sc;
}

function createBlur(radius: number, offset?: { x: number; y: number }, spread = 0): BlurFilter {
  const quality = Math.min(8, Math.max(2, Math.ceil(radius / 4)));
  const blur = new BlurFilter({
    strength: radius,
    quality,
    resolution: res,
  });
  const offsetMax = Math.max(
    Math.abs(offset?.x ?? 0),
    Math.abs(offset?.y ?? 0),
  );
  blur.padding = radius * 4 + offsetMax + Math.abs(spread);
  return blur;
}

/** Find index of the first Graphics child (the main shape). */
function findGraphicsIndex(container: Container): number {
  for (let i = 0; i < container.children.length; i++) {
    const child = container.children[i];
    if (child instanceof Graphics && child.label !== '__shadow') {
      return i;
    }
  }
  return -1;
}

function teardown(
  container: Container,
  prev: { shadowContainers: Container[]; blurFilters: Filter[] },
): void {
  for (const sc of prev.shadowContainers) {
    container.removeChild(sc);
    sc.destroy({ children: true });
  }
  for (const f of prev.blurFilters) {
    f.destroy();
  }
  container.filters = null;
}
