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

  packOne(w: number, h: number, id: string): AtlasBin | null {
    const cached = this.bins.get(id);
    if (cached) return cached;
    const bin = this.pack.packOne(w, h);
    if (bin === null) return null;
    const result: AtlasBin = { id, x: bin.x, y: bin.y, w: bin.w, h: bin.h, lastFrame: 0 };
    this.bins.set(id, result);
    return result;
  }

  touch(id: string, frame: number): void {
    const bin = this.bins.get(id);
    if (bin) bin.lastFrame = frame;
  }

  unref(id: string): void {
    const bin = this.bins.get(id);
    if (!bin) return;
    this.pack.unref({ x: bin.x, y: bin.y, w: bin.w, h: bin.h, id: 0, refcount: 1 } as never);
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
