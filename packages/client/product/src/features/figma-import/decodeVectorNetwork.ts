/**
 * The shape a designer drew, from `vectorData.vectorNetworkBlob`.
 *
 * Little-endian: the counts of vertices, segments and regions (u32 each), then
 *   vertex   style u32, x f32, y f32
 *   segment  style u32, start u32, its tangent 2 × f32, end u32, its tangent
 *   region   style u32 · 2 + nonzero, loops u32, each: length u32, segments u32
 * A tangent is relative to its vertex. A style is an entry of the vector's
 * `styleOverrideTable`, 0 for none.
 */
interface Point {
  readonly x: number;
  readonly y: number;
}

export interface VectorNetwork {
  readonly vertices: readonly (Point & { readonly styleID: number })[];
  readonly segments: readonly {
    readonly styleID: number;
    readonly start: number;
    readonly end: number;
    readonly tangentStart: Point;
    readonly tangentEnd: Point;
  }[];
  /** What a fill paints; lines outside every region are only stroked. */
  readonly regions: readonly {
    readonly evenodd: boolean;
    /** Each a closed way round, as segment indices. */
    readonly loops: readonly (readonly number[])[];
  }[];
}

const VERTEX_BYTES = 12;
const SEGMENT_BYTES = 28;
const REGION_BYTES = 8;
const INDEX_BYTES = 4;

/** Null for anything that does not read as that. */
export function decodeVectorNetwork(bytes: Uint8Array): VectorNetwork | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const int = () => {
    at += 4;
    return view.getUint32(at - 4, true);
  };
  const point = (): Point => {
    at += 8;
    return {
      x: view.getFloat32(at - 8, true),
      y: view.getFloat32(at - 4, true),
    };
  };
  /** Reads `count` items, never more than the bytes left could hold. */
  const list = <T>(count: number, bytesEach: number, read: () => T): T[] => {
    if (count * bytesEach > bytes.length - at) throw new RangeError('count');
    return Array.from({ length: count }, read);
  };
  try {
    const [vertexCount, segmentCount, regionCount] = [int(), int(), int()];
    const vertices = list(vertexCount, VERTEX_BYTES, () => ({
      styleID: int(),
      ...point(),
    }));
    const segments = list(segmentCount, SEGMENT_BYTES, () => {
      const styleID = int();
      const [start, tangentStart] = [int(), point()];
      const [end, tangentEnd] = [int(), point()];
      return { styleID, start, end, tangentStart, tangentEnd };
    });
    const regions = list(regionCount, REGION_BYTES, () => {
      const evenodd = (int() & 1) === 0;
      const loops = list(int(), INDEX_BYTES, () =>
        list(int(), INDEX_BYTES, int),
      );
      return { evenodd, loops };
    });
    const isSound =
      vertices.every(isFinitePoint) &&
      segments.every(
        ({ start, end, tangentStart, tangentEnd }) =>
          start < vertices.length &&
          end < vertices.length &&
          isFinitePoint(tangentStart) &&
          isFinitePoint(tangentEnd),
      ) &&
      regions.every(({ loops }) =>
        loops.every((loop) => loop.every((index) => index < segments.length)),
      );
    return isSound ? { vertices, segments, regions } : null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

const isFinitePoint = ({ x, y }: Point) =>
  Number.isFinite(x) && Number.isFinite(y);
