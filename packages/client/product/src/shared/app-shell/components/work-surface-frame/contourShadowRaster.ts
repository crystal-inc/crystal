import { useCallback, useSyncExternalStore } from 'react';
import { createCacheScope } from '@repo/shared';
import { WORK_SURFACE_CORNER_RADIUS, WORK_SURFACE_GUTTER } from '../../metrics';
import {
  createWorkSurfaceContourPath,
  type WorkSurfaceTopExtension,
} from './contour';
import {
  createInnerShadowPixels,
  type InnerShadowColor,
  type InnerShadowLayer,
} from './innerShadowRaster';

/**
 * The work-surface contour's inner shadow, pre-rasterized once and then only
 * stretched and translated.
 *
 * WHY THIS EXISTS. The shadow used to be an SVG `<filter>` on an element the
 * width of the frame, so every frame of a left-panel drag resized it. WebKit
 * rasterizes SVG filters in software — its CoreImage backend is
 * `status: unstable, default:false`, and `SourceAlpha` disqualifies the whole
 * graph from the CoreGraphics path — and `SVGResourcesCache` drops the cached
 * result on ANY layout of an element that merely has a filter. Measured on this
 * app at 1200x800 @2x: **6 FPS in WebKit against 56 in Chromium**, and 58 FPS
 * with nothing changed but that one filter switched off. Layer-promotion hints
 * do nothing, because `RenderLayerBacking` refuses to composite a reference
 * filter at all.
 *
 * WHY SPLITTING IT IS EXACT RATHER THAN AN APPROXIMATION. An inner shadow is
 * LOCAL: at any point it depends only on the contour within about 3σ (24px for
 * the ambient σ=8 layer). `createWorkSurfaceContourPath` already refuses a tab
 * that comes near the corners, so the rounded rect's shadow and the tab's never
 * overlap — and away from the tab, the union's shadow simply IS the plain
 * rect's. Straight edges are uniform along their length, so stretching one
 * column of them repeats pixels rather than resampling them.
 *
 * WHAT IS BAKED, AND WHAT IS NOT.
 * - `rect` — the rounded rect, 9-sliced. Baked at a canonical width AND height,
 *   so neither a panel drag nor a window resize needs a new raster. Its
 *   top-centre tile is deliberately CLEARED: a stretched top band would paint
 *   straight across the tab's mouth, where the union has no edge at all, and a
 *   sprite laid over it composites — it cannot erase.
 * - `band` — one column of the top edge, stretched with `scaleX` to fill from
 *   each corner up to the sprite.
 * - `spriteLeft` / `spriteMiddle` / `spriteRight` — the tab, cut from the true
 *   union so it carries the shoulder fillets and the mouth's emptiness. It is
 *   pre-sliced horizontally, because the tab's
 *   width is NOT stable: measured on one drag with three pages open it swept
 *   110.3 → 72 continuously. A per-width raster would rebuild seven times
 *   mid-gesture. Separate bitmap layers are intentional: macOS WKWebView can
 *   silently omit the filled centre of a horizontally sliced `border-image`.
 *
 * The SVG filter is NOT used to bake these images. A real macOS WKWebView
 * produces a nearly transparent bitmap when an SVG filter is loaded through an
 * Image and drawn to a canvas, even though headless WebKit does not. We draw
 * only the contour mask with Path2D and perform the small Gaussian/subtraction
 * operation over ImageData, which keeps the result renderer-independent.
 *
 * The result depends only on the shadow COLOURS and the device pixel ratio, so
 * it is baked once per theme and cached for the session.
 */
export interface ContourShadowRasters {
  /** 9-slice source for the rounded rect, top edge omitted. */
  rect: string;
  /** One stretchable column of the top edge. */
  band: string;
  /** Fixed left side of the tab contour. */
  spriteLeft: string;
  /** Stretchable straight middle of the tab contour. */
  spriteMiddle: string;
  /** Fixed right side of the tab contour. */
  spriteRight: string;
  /** Fixed corner/edge inset of `rect` and `band`, in CSS px. Includes the bleed. */
  cap: number;
  /** Transparent margin baked around the contour, in CSS px. */
  bleed: number;
  /** Fixed left/right inset of `sprite`, in CSS px. */
  spriteCap: number;
  /** How far the sprite reaches above the frame's top, in CSS px. */
  spriteRise: number;
  /** Total sprite height, in CSS px. */
  spriteHeight: number;
  /** How far the widest blur reaches, in CSS px. */
  blurReach: number;
  /** Device pixel ratio the rasters were baked at. */
  dpr: number;
}

/**
 * How far the widest blur reaches. The usual "3σ" figure is really WebKit's and
 * Blink's shared box-blur outset — `3 * kernelSize / 2` where
 * `kernelSize ≈ 1.88σ` — which lands at 2.82σ, so 24px covers σ=8 with room.
 */
const BLUR_REACH = 24;
/**
 * A margin of transparent pixels around the baked contour.
 *
 * Baking the path flush with the raster's edge CLIPS its antialiasing exactly
 * where an inner shadow is darkest, so the outermost pixels come out lighter
 * than the live filter's. Measured as a 3-4px band around the whole perimeter,
 * invisible in the light theme and plain in the dark one, where the shadow is
 * six times stronger. The bleed is added to the slice inset and subtracted from
 * the layer's box, so the shadow still lands exactly on the contour.
 */
const BAKE_BLEED = 4;
const TIGHT_SIGMA = 1;
const AMBIENT_SIGMA = 8;

interface ShadowColors {
  tight: string;
  ambient: string;
}

export interface ContourShadowRasterInput extends ShadowColors {
  dpr: number;
  /** The frame's outer corner radius — it shapes the 9-slice's corners. */
  cornerRadius: number;
  tabHeight: number;
  shoulderRadius: number;
  topRadius: number;
}

type RasterGeometry = Pick<
  WorkSurfaceTopExtension,
  'height' | 'shoulderRadius' | 'topRadius'
> & { cornerRadius: number };

function rasterizeContour(
  pathData: string,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  layers: readonly InnerShadowLayer[],
  translateX = 0,
  translateY = 0,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(cssWidth * dpr);
  canvas.height = Math.ceil(cssHeight * dpr);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D is unavailable');

  context.setTransform(dpr, 0, 0, dpr, translateX * dpr, translateY * dpr);
  context.fillStyle = '#000';
  context.fill(new Path2D(pathData));

  const source = context.getImageData(0, 0, canvas.width, canvas.height);
  const mask = new Uint8ClampedArray(canvas.width * canvas.height);
  for (let index = 0; index < mask.length; index += 1) {
    mask[index] = source.data[index * 4 + 3]!;
  }
  const pixels = createInnerShadowPixels(
    mask,
    canvas.width,
    canvas.height,
    layers,
  );
  context.setTransform(1, 0, 0, 1, 0, 0);
  const imageData = context.createImageData(canvas.width, canvas.height);
  imageData.data.set(pixels);
  context.putImageData(imageData, 0, 0);
  return canvas;
}

function parseColor(value: string): InnerShadowColor {
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D is unavailable');
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(
    0,
    0,
    1,
    1,
  ).data;
  return { red, green, blue, alpha: alpha / 255 };
}

function cropCanvas(
  source: HTMLCanvasElement,
  sourceX: number,
  width: number,
  sourceY = 0,
  height = source.height - sourceY,
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D is unavailable');
  context.drawImage(
    source,
    sourceX,
    sourceY,
    width,
    height,
    0,
    0,
    width,
    height,
  );
  return canvas.toDataURL('image/png');
}

export async function createContourShadowRasters(
  input: ContourShadowRasterInput,
): Promise<ContourShadowRasters> {
  const { dpr, cornerRadius, tabHeight, shoulderRadius, topRadius } = input;
  const cap = cornerRadius + BLUR_REACH + BAKE_BLEED;
  const rectSize = cap * 2 + 8;
  const layers: readonly InnerShadowLayer[] = [
    { color: parseColor(input.ambient), sigma: AMBIENT_SIGMA * dpr },
    { color: parseColor(input.tight), sigma: TIGHT_SIGMA * dpr },
  ];

  // Baked with ZERO insets, so the contour is flush with the raster's edges
  // and the raster owns no assumption about the app's gutters. The layer that
  // wears it is positioned at the contour's box, so any inset is applied once,
  // there — baking one in too would count it twice and slide the whole shadow
  // off its edge.
  const rectPath = createWorkSurfaceContourPath({
    frameWidth: rectSize,
    frameHeight: rectSize,
    leftInset: BAKE_BLEED,
    topInset: BAKE_BLEED,
    rightInset: BAKE_BLEED,
    bottomInset: BAKE_BLEED,
    cornerRadius,
  });

  const rectCanvas = rasterizeContour(
    rectPath,
    rectSize,
    rectSize,
    dpr,
    layers,
  );
  const band = rectCanvas.toDataURL('image/png');

  // Clear the top-centre tile. See the note on `rect` above — this is the whole
  // reason the top edge is rebuilt from bands instead of coming along for free.
  rectCanvas
    .getContext('2d')
    ?.clearRect(cap * dpr, 0, rectCanvas.width - cap * 2 * dpr, cap * dpr);
  const rect = rectCanvas.toDataURL('image/png');

  const spriteCap = BLUR_REACH + shoulderRadius + topRadius;
  // The sprite owns the raised tab, its shoulder arcs and one blur reach of the
  // straight edge on either side. Its bottom also includes one blur reach inside
  // the frame, so the shoulder shadow can fade instead of being cut into a
  // vertical seam. ContourShadowLayers ends the bands at the sprite's cut edges,
  // ensuring these pixels are painted exactly once.
  const spriteRise = tabHeight + BLUR_REACH;
  const spriteHeight = spriteRise + BLUR_REACH;
  const bakeTabWidth = topRadius * 2 + 8;
  const spriteWidth = spriteCap * 2 + 8;
  // Keep a blur reach outside the visible crop while baking. Without this
  // context the canvas boundary itself becomes a pair of vertical inner edges.
  const spriteBakePadding = BLUR_REACH;
  const localLeft = BLUR_REACH + shoulderRadius;
  // The contour is drawn far wider than the crop and shifted back, so the rect's
  // own edges fall outside and the sprite carries only the tab's shadow. The tab
  // is positioned in PRE-shift coordinates, so it must be offset by the same
  // amount — omitting that slides it off the crop and leaves a bare top edge,
  // which then paints across the mouth the sprite exists to keep empty.
  const overhang = 200;
  const spritePath = createWorkSurfaceContourPath({
    frameWidth: spriteWidth + overhang * 2,
    frameHeight: overhang * 2,
    leftInset: WORK_SURFACE_GUTTER,
    topInset: 0,
    rightInset: WORK_SURFACE_GUTTER,
    bottomInset: WORK_SURFACE_GUTTER,
    cornerRadius,
    extension: {
      left: localLeft + overhang,
      width: bakeTabWidth,
      height: tabHeight,
      shoulderRadius,
      topRadius,
      frameWidth: spriteWidth + overhang * 2,
      frameHeight: overhang * 2,
    },
  });

  // The union continues below the sprite crop. Bake one full blur reach past
  // the visible bitmap so the convolution sees that continuation; otherwise
  // the raster boundary itself looks like a horizontal shape edge and creates
  // a rectangular inner shadow across the bottom of the tab sprite.
  const spriteCanvas = rasterizeContour(
    spritePath,
    spriteWidth + spriteBakePadding * 2,
    spriteHeight + BLUR_REACH,
    dpr,
    layers,
    -overhang + spriteBakePadding,
    spriteRise,
  );
  const spriteCropPixels = Math.round(spriteBakePadding * dpr);
  const spriteWidthPixels = Math.round(spriteWidth * dpr);
  const spriteCapPixels = Math.round(spriteCap * dpr);
  const spriteHeightPixels = Math.ceil(spriteHeight * dpr);
  const spriteMiddlePixels = Math.max(
    1,
    spriteWidthPixels - spriteCapPixels * 2,
  );

  return {
    rect,
    band,
    spriteLeft: cropCanvas(
      spriteCanvas,
      spriteCropPixels,
      spriteCapPixels,
      0,
      spriteHeightPixels,
    ),
    spriteMiddle: cropCanvas(
      spriteCanvas,
      spriteCropPixels + spriteCapPixels,
      spriteMiddlePixels,
      0,
      spriteHeightPixels,
    ),
    spriteRight: cropCanvas(
      spriteCanvas,
      spriteCropPixels + spriteWidthPixels - spriteCapPixels,
      spriteCapPixels,
      0,
      spriteHeightPixels,
    ),
    cap,
    bleed: BAKE_BLEED,
    spriteCap,
    spriteRise,
    spriteHeight,
    blurReach: BLUR_REACH,
    dpr,
  };
}

// ---------------------------------------------------------------------------
// Session cache. Keyed on everything the raster depends on, which is the two
// colours, the device pixel ratio and the tab's fixed geometry — deliberately
// NOT the frame's size or the tab's width or position, all of which are handled
// by stretching and translating what is already baked.
// ---------------------------------------------------------------------------

// Two themes across the usual DPR/geometry variants fit without rebaking.
// Custom themes and display changes remain correct after eviction; they simply
// bake again instead of retaining canvas backing stores for the whole process.
const MAX_CACHED_RASTER_VARIANTS = 8;
const rasterCacheScope = createCacheScope();
const cache = rasterCacheScope.boundedMap<string, ContourShadowRasters>(
  MAX_CACHED_RASTER_VARIANTS,
);
const inFlight = new Set<string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function readColors(): ShadowColors {
  const style = getComputedStyle(document.documentElement);
  return {
    tight:
      style.getPropertyValue('--app-work-surface-shadow-tight').trim() ||
      'transparent',
    ambient:
      style.getPropertyValue('--app-work-surface-shadow-ambient').trim() ||
      'transparent',
  };
}

function keyOf(input: ContourShadowRasterInput): string {
  return [
    input.tight,
    input.ambient,
    input.dpr,
    input.cornerRadius,
    input.tabHeight,
    input.shoulderRadius,
    input.topRadius,
  ].join('|');
}

/**
 * The rasters for the current theme, or `null` while the first bake for it is
 * still running. Callers render the original live filter in the meantime, so the
 * first paint is correct and the swap is invisible.
 *
 * Theme is observed through the resolved custom properties rather than through
 * the theme store, so this stays independent of how a theme is chosen.
 */
export function useContourShadowRasters(
  extension: WorkSurfaceTopExtension | null | undefined,
  cornerRadius: number = WORK_SURFACE_CORNER_RADIUS,
): ContourShadowRasters | null {
  const enabled = !!extension;
  const tabHeight = extension?.height ?? 0;
  const shoulderRadius = extension?.shoulderRadius ?? 0;
  const topRadius = extension?.topRadius ?? 0;

  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!enabled) return () => {};
      const geometry = {
        height: tabHeight,
        shoulderRadius,
        topRadius,
        cornerRadius,
      };
      listeners.add(onChange);
      // A theme flip is a class change on <html>; watching the attribute keeps
      // this from having to know which store, media query or toggle caused it.
      const observer = new MutationObserver(() => {
        void ensure(geometry);
      });
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style'],
      });
      void ensure(geometry);
      return () => {
        listeners.delete(onChange);
        observer.disconnect();
      };
    },
    [cornerRadius, enabled, shoulderRadius, tabHeight, topRadius],
  );

  const getSnapshot = useCallback(() => {
    if (!enabled) return null;
    return (
      cache.get(
        keyOf(
          inputFor({
            height: tabHeight,
            shoulderRadius,
            topRadius,
            cornerRadius,
          }),
        ),
      ) ?? null
    );
  }, [cornerRadius, enabled, shoulderRadius, tabHeight, topRadius]);

  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}

function inputFor(geometry: RasterGeometry): ContourShadowRasterInput {
  return {
    ...readColors(),
    dpr: window.devicePixelRatio || 1,
    cornerRadius: geometry.cornerRadius,
    tabHeight: geometry.height,
    shoulderRadius: geometry.shoulderRadius,
    topRadius: geometry.topRadius,
  };
}

async function ensure(geometry: RasterGeometry): Promise<void> {
  const input = inputFor(geometry);
  const key = keyOf(input);
  if (cache.has(key) || inFlight.has(key)) return;
  inFlight.add(key);
  try {
    const rasters = await createContourShadowRasters(input);
    cache.set(key, rasters);
    notify();
  } catch {
    // A failed bake leaves the cache empty, which keeps the live filter in
    // place — correct, merely slow, rather than a frame with no shadow at all.
  } finally {
    inFlight.delete(key);
  }
}
