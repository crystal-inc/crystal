// Minimal ambient stub for @mapbox/shelf-pack — extend as new methods are consumed.
declare module '@mapbox/shelf-pack' {
  export interface Bin {
    id: string | number;
    x: number;
    y: number;
    w: number;
    h: number;
    refcount: number;
  }

  export default class ShelfPack {
    constructor(w: number, h: number, options?: { autoResize?: boolean });
    packOne(w: number, h: number, id?: string | number): Bin | null;
    getBin(id: string | number): Bin | undefined;
    unref(bin: Bin): number;
  }
}
