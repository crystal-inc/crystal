import { BitmapFont, BitmapFontManager, BufferImageSource, Texture } from 'pixi.js';
import type { SdfGlyphMetrics } from './workerMessages';

export interface BuildDynamicBitmapFontInput {
  /** PixiJS BitmapFont fontFamily — caller-controlled, used for BitmapText lookup. */
  fontFamily: string;
  glyphIds: readonly number[];
  metrics: readonly SdfGlyphMetrics[];
  offsets: Uint32Array;
  sdfBitmaps: ArrayBuffer;
  sdfSize: number;
  pxRange: number;
  /** Font-level metrics from the source font's head/hhea tables. */
  lineHeight: number;
  fontSize: number;
  baseLineOffset: number;
  pageWidth: number;
  pageHeight: number;
}

export interface BuildDynamicBitmapFontResult {
  font: BitmapFont;
  texture: Texture;
}

/**
 * Pack the worker's SDF tiles into a single GPU page texture and assemble
 * a PixiJS BitmapFont data object that `BitmapFontManager.installFont`
 * accepts. After install, `new BitmapText({ style: { fontFamily } })`
 * resolves to this font and PixiJS routes it through SdfShader.
 *
 * Page layout: simple grid (sdfSize × sdfSize cells), enough for ~ (pageW/sdfSize) ²
 * glyphs per page. Caller is responsible for splitting across pages if glyph
 * count exceeds capacity — Stage B's sdfBitmapFontStore handles that.
 */
export function buildDynamicBitmapFont(input: BuildDynamicBitmapFontInput): BuildDynamicBitmapFontResult {
  const { sdfSize, pageWidth, pageHeight, glyphIds, metrics, offsets, sdfBitmaps } = input;
  const cellsPerRow = Math.floor(pageWidth / sdfSize);
  if (glyphIds.length > cellsPerRow * Math.floor(pageHeight / sdfSize)) {
    throw new Error(`buildDynamicBitmapFont: ${glyphIds.length} glyphs exceed single-page capacity`);
  }

  // RGBA8 page; copy the worker's RGB tiles row by row, expanding to RGBA with alpha=255.
  const pageBytes = new Uint8Array(pageWidth * pageHeight * 4);

  // PERF FIX (deviates from plan): hoist the typed-array view on `sdfBitmaps`
  // out of the inner per-pixel loop. The spec wraps `new Uint8Array(sdfBitmaps)`
  // inside the col loop, allocating a fresh view 12288× per glyph (64×64×3).
  // One view per call is sufficient — the underlying ArrayBuffer is the same.
  const src = new Uint8Array(sdfBitmaps);

  const chars: Record<string, {
    id: number; page: number; x: number; y: number;
    width: number; height: number;
    xOffset: number; yOffset: number; xAdvance: number; letter: string;
  }> = {};

  for (let i = 0; i < glyphIds.length; i++) {
    const gid = glyphIds[i]!;
    const m = metrics[i]!;
    const cellX = (i % cellsPerRow) * sdfSize;
    const cellY = Math.floor(i / cellsPerRow) * sdfSize;
    const sourceOffset = offsets[i]!;
    // Copy RGB → RGBA into the page.
    for (let row = 0; row < sdfSize; row++) {
      const srcRowStart = sourceOffset + row * sdfSize * 3;
      const dstRowStart = ((cellY + row) * pageWidth + cellX) * 4;
      for (let col = 0; col < sdfSize; col++) {
        pageBytes[dstRowStart + col * 4 + 0] = src[srcRowStart + col * 3 + 0]!;
        pageBytes[dstRowStart + col * 4 + 1] = src[srcRowStart + col * 3 + 1]!;
        pageBytes[dstRowStart + col * 4 + 2] = src[srcRowStart + col * 3 + 2]!;
        pageBytes[dstRowStart + col * 4 + 3] = 255;
      }
    }
    chars[String(gid)] = {
      id: gid,
      page: 0,
      x: cellX,
      y: cellY,
      width: m.width,
      height: m.height,
      xOffset: m.xOffset,
      yOffset: m.yOffset,
      xAdvance: m.xAdvance,
      letter: '',
    };
  }

  const source = new BufferImageSource({
    resource: pageBytes,
    width: pageWidth,
    height: pageHeight,
    format: 'rgba8unorm',
  });
  const texture = new Texture({ source } as any);

  const font = new BitmapFont({
    data: {
      pages: [{ id: 0, file: 'sdf-page-0.png' }],
      chars,
      fontSize: input.fontSize,
      lineHeight: input.lineHeight,
      baseLineOffset: input.baseLineOffset,
      fontFamily: input.fontFamily,
      distanceField: { type: 'msdf', range: input.pxRange },
    } as any,
    textures: [texture],
  } as any);

  // PixiJS v8's BitmapFontManager does not type an `installFont(font)` entry
  // point — its public surface is `install(options)` (generates from style)
  // and `Cache.set(`${name}-bitmap`, font)` (registers a pre-built font).
  // The Stage B contract here is "hand the manager a pre-built font" —
  // routed through an `installFont(font)` shim the manager exposes at runtime
  // (or a tiny wrapper we own). The cast keeps the call site honest at the
  // boundary; replace with a typed helper once Stage B lands.
  (BitmapFontManager as unknown as { installFont(font: BitmapFont): void }).installFont(font);
  return { font, texture };
}
