// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./shelf-pack.d.ts" />
// `@mapbox/shelf-pack` ships no TypeScript declarations. The co-located
// ambient `.d.ts` is scoped to the renderer's own tsconfig; apps that walk
// our source files via project references (apps/web) need the reference
// directive to pull the module declaration in explicitly.
import ShelfPack from '@mapbox/shelf-pack';

export type AtlasFormat = 'R8' | 'RGBA8';

export interface AtlasBin {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  lastFrame: number;
}

export interface AtlasPageOptions {
  width: number;
  height: number;
  format: AtlasFormat;
}

export class AtlasPage {
  private pack: ShelfPack;
  private bins = new Map<string, AtlasBin>();
  readonly width: number;
  readonly height: number;
  readonly format: AtlasFormat;

  constructor(opts: AtlasPageOptions) {
    this.width = opts.width;
    this.height = opts.height;
    this.format = opts.format;
    this.pack = new ShelfPack(opts.width, opts.height);
  }

  /**
   * Pack a tile of (w, h) under the given id, or return the previously-cached
   * bin if `id` was already packed. The cache hit does NOT re-validate (w, h) —
   * callers must `unref` + repack when the dimensions for an id change.
   */
  packOne(w: number, h: number, id: string): AtlasBin | null {
    const cached = this.bins.get(id);
    if (cached) return cached;
    const bin = this.pack.packOne(w, h, id);
    if (bin === null) return null;
    const result: AtlasBin = { id, x: bin.x, y: bin.y, w: bin.w, h: bin.h, lastFrame: -1 };
    this.bins.set(id, result);
    return result;
  }

  touch(id: string, frame: number): void {
    const bin = this.bins.get(id);
    if (bin) bin.lastFrame = frame;
  }

  unref(id: string): void {
    const internal = this.pack.getBin(id);
    if (internal) this.pack.unref(internal);
    this.bins.delete(id);
  }

  get(id: string): AtlasBin | undefined {
    return this.bins.get(id);
  }

  has(id: string): boolean {
    return this.bins.has(id);
  }

  entries(): IterableIterator<AtlasBin> {
    return this.bins.values();
  }
}
