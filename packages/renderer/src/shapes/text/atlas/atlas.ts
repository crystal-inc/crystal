import { AtlasPage, type AtlasFormat, type AtlasBin } from './page';

export interface AtlasKeyInput {
  fontHash: string;
  sizeBucket: number;
  weight: number;
  glyphId: number;
  axes: string;
  subpixelBin: 0 | 1 | 2;
}

export function atlasKey(input: AtlasKeyInput): string {
  return `${input.fontHash}|${input.sizeBucket}|${input.weight}|${input.glyphId}|${input.axes}|${input.subpixelBin}`;
}

export interface AtlasLocation extends AtlasBin {
  pageIndex: number;
  format: AtlasFormat;
}

export interface GlyphAtlasOptions {
  pageWidth: number;
  pageHeight: number;
  maxPages: number;
  sweepThreshold?: number; // frames; default 600
}

export type EvictionListener = (id: string, format: AtlasFormat) => void;

export class GlyphAtlas {
  private pagesByFormat: Record<AtlasFormat, AtlasPage[]> = { R8: [], RGBA8: [] };
  private currentFrame = 0;
  private readonly maxPages: number;
  private readonly sweepThreshold: number;
  private readonly pageWidth: number;
  private readonly pageHeight: number;
  private evictionListeners = new Set<EvictionListener>();

  constructor(opts: GlyphAtlasOptions) {
    this.maxPages = opts.maxPages;
    this.sweepThreshold = opts.sweepThreshold ?? 600;
    this.pageWidth = opts.pageWidth;
    this.pageHeight = opts.pageHeight;
  }

  /**
   * Subscribe to bin evictions. Fires synchronously inside `sweep(...)` after
   * the page has dropped the bin but before `alloc` retries. Used by the GPU
   * service to invalidate any `PIXI.Texture` wrapper it cached for that key.
   * Returns an unsubscribe handle.
   */
  onEvict(listener: EvictionListener): () => void {
    this.evictionListeners.add(listener);
    return () => { this.evictionListeners.delete(listener); };
  }

  alloc(w: number, h: number, id: string, format: AtlasFormat): AtlasLocation | null {
    // Reject tiles that can never fit any page, even an empty one.
    // Without this guard, the "open new page" branch below would leak empty pages.
    if (w > this.pageWidth || h > this.pageHeight) return null;

    const pages = this.pagesByFormat[format];

    // Try existing pages
    for (let i = 0; i < pages.length; i++) {
      const bin = pages[i]!.packOne(w, h, id);
      if (bin) {
        pages[i]!.touch(id, this.currentFrame);
        return { ...bin, pageIndex: i, format };
      }
    }

    // Open new page if under cap
    if (pages.length < this.maxPages) {
      const page = new AtlasPage({ width: this.pageWidth, height: this.pageHeight, format });
      pages.push(page);
      const bin = page.packOne(w, h, id);
      if (bin) {
        page.touch(id, this.currentFrame);
        return { ...bin, pageIndex: pages.length - 1, format };
      }
    }

    // Sweep stale tiles and retry once
    if (this.sweep(format)) {
      for (let i = 0; i < pages.length; i++) {
        const bin = pages[i]!.packOne(w, h, id);
        if (bin) {
          pages[i]!.touch(id, this.currentFrame);
          return { ...bin, pageIndex: i, format };
        }
      }
    }
    return null;
  }

  private sweep(format: AtlasFormat): boolean {
    const pages = this.pagesByFormat[format];
    let evicted = false;
    for (const page of pages) {
      const stale: string[] = [];
      for (const bin of page.entries()) {
        if (this.currentFrame - bin.lastFrame > this.sweepThreshold) stale.push(bin.id);
      }
      for (const id of stale) {
        page.unref(id);
        evicted = true;
        for (const listener of this.evictionListeners) {
          listener(id, format);
        }
      }
    }
    return evicted;
  }

  touch(id: string, format: AtlasFormat, frame: number): void {
    for (const page of this.pagesByFormat[format]) {
      if (page.has(id)) {
        page.touch(id, frame);
        return;
      }
    }
  }

  has(id: string, format: AtlasFormat): boolean {
    return this.pagesByFormat[format].some((p) => p.has(id));
  }

  advanceFrame(frame: number): void {
    this.currentFrame = frame;
  }
}
