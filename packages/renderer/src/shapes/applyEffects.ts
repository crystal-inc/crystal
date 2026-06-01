import { BlurFilter, Container, Graphics, type Filter } from 'pixi.js';
import { getGeometryConfig, type BaseNode } from '@repo/engine/nodes';
import { rgbaToPixi, BLACK, WHITE, type RGBA, type Effect } from '@repo/paint';
import { drawRoundedRect } from './helpers';

function getResolution(): number {
  return window.devicePixelRatio ?? 1;
}

function drawShadowShape(g: Graphics, node: BaseNode, color: RGBA): void {
  g.clear();
  const { width: w, height: h } = node.components.transform;

  switch (getGeometryConfig(node).primitive) {
    case 'ellipse': {
      const rx = w / 2;
      const ry = h / 2;
      g.ellipse(rx, ry, rx, ry);
      break;
    }
    case 'rect': {
      const cr = node.components.cornerRadius?.cornerRadius ?? 0;
      const cs = node.components.cornerSmoothing?.cornerSmoothing ?? 0;
      drawRoundedRect(g, 0, 0, w, h, cr, cs);
      break;
    }
    case 'polyline':
    case 'path':
    case 'none':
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
          // Bake the filter to a texture (see createShadowContainer for why) —
          // avoids the per-frame batcher crash from live shadow BlurFilters.
          sc.cacheAsTexture(true);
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
          resolution: getResolution(),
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
    // Bake the blurred shadow to a texture so its BlurFilter runs ONCE (at cache
    // time) instead of every frame. A live BlurFilter is re-evaluated during
    // PixiJS's per-frame renderable collection; with several shadows in a scene
    // (an imported web page) that path deterministically corrupts PixiJS's batcher
    // (`Batcher.break` reads a null `batch.textures`), throwing mid-render and
    // blanking the WHOLE canvas every frame. cacheAsTexture composites a baked
    // texture instead, so the crash-prone live-filter collection never runs — and
    // it's faster (blurred once, not per frame). The container is a throwaway
    // rebuilt on effect/size change, so the bake refreshes automatically.
    sc.cacheAsTexture(true);
  }

  return sc;
}

function createBlur(radius: number, offset?: { x: number; y: number }, spread = 0): BlurFilter {
  const quality = Math.min(8, Math.max(2, Math.ceil(radius / 4)));
  const blur = new BlurFilter({
    strength: radius,
    quality,
    resolution: getResolution(),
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
