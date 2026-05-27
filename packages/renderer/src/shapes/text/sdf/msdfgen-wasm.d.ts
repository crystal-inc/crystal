// Ambient module declaration for msdfgen-wasm.
//
// The upstream package ships TypeScript declarations at
// `dist/types/index.d.ts` but does NOT advertise a `types` condition in its
// package.json `exports` map. With `moduleResolution: Bundler` (and any
// strict resolver), TS therefore can't find the types via the import path.
// Vite/vitest bundle just fine because they read the `types` top-level
// fallback. This shim mirrors the upstream surface so tsc agrees.
//
// Keep in sync with node_modules/msdfgen-wasm/dist/types/Msdfgen.d.ts +
// Bitmap.d.ts. We declare only the surface our adapter consumes.

declare module 'msdfgen-wasm' {
  export interface MsdfOptions {
    size: number;
    range: number;
    scanline?: boolean;
    edgeColoring?: 'simple' | 'inktrap' | 'distance';
    edgeThresholdAngle?: number;
  }

  export interface FontMetrics {
    emSize: number;
    ascenderY: number;
    descenderY: number;
    lineHeight: number;
    underlineY: number;
    underlineThickness: number;
    spaceAdvance: number;
    tabAdvance: number;
  }

  export interface Glyph {
    unicode: number;
    index: number;
    advance: number;
    left: number;
    bottom: number;
    right: number;
    top: number;
    // Upstream types declare `kerning: [Glyph, number][]` — we don't consume
    // it, so leave it as readonly unknown[] to keep the surface narrow.
    kerning: ReadonlyArray<readonly [Glyph, number]>;
  }

  export interface MsdfData {
    scale: number;
    xTranslate: number;
    yTranslate: number;
    range: number;
    edgeColoring: 'simple' | 'inktrap' | 'distance';
    edgeThresholdAngle: number;
    width: number;
    height: number;
    scanline: boolean;
  }

  export class Bitmap {
    readonly width: number;
    readonly height: number;
    readonly data: Uint32Array;
    get buffer(): ArrayBufferLike;
  }

  export class Msdfgen {
    static create(wasm: ArrayBufferLike): Promise<Msdfgen>;
    loadFont(data: Uint8Array, characters?: number[]): void;
    // NOTE: upstream typo — method name is `computeGlpyhMsdfData` (not
    // `computeGlyphMsdfData`). Do not "fix".
    computeGlpyhMsdfData(glyph: Glyph, options: MsdfOptions): MsdfData;
    loadGlyphs(
      characters: number[],
      options?: { preprocess: boolean },
    ): void;
    generateBitmap(glyph: Glyph, config: MsdfData): Bitmap;
    getGlyph(unicode: number): Glyph;
    get metrics(): FontMetrics;
  }

  export default Msdfgen;
}
