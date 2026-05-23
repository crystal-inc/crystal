declare module '@mapbox/shelf-pack' {
  interface Bin {
    x: number;
    y: number;
    w: number;
    h: number;
  }
  class ShelfPack {
    constructor(w: number, h: number, options?: { autoResize?: boolean });
    packOne(w: number, h: number, id?: string | number): Bin | null;
    unref(bin: Bin): number;
  }
  export default ShelfPack;
}
