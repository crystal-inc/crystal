/**
 * The points and segments of a Figma vector, from `vectorNetworkBlob`.
 *
 * Little-endian: the counts of vertices, segments and regions (u32 each), then
 *   vertex   style u32, x f32, y f32
 *   segment  style u32, start u32, its tangent 2 × f32, end u32, its tangent
 * and the regions, which are not read: the area they fill is in `fillGeometry`.
 * A tangent is relative to its vertex. A style is an entry of the vector's
 * `styleOverrideTable`, 0 for none.
 */
export interface VectorNetwork {
  readonly vertices: readonly {
    readonly styleID: number;
    readonly x: number;
    readonly y: number;
  }[];
  readonly segments: readonly {
    readonly styleID: number;
    readonly start: number;
    readonly end: number;
    readonly tangentStart: { readonly x: number; readonly y: number };
    readonly tangentEnd: { readonly x: number; readonly y: number };
  }[];
}

const HEADER_BYTES = 12;
const VERTEX_BYTES = 12;
const SEGMENT_BYTES = 28;

/** Null when the blob is shorter than it says. */
export function decodeVectorNetwork(bytes: Uint8Array): VectorNetwork | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.byteLength < HEADER_BYTES) return null;
  const int = (at: number) => view.getUint32(at, true);
  const point = (at: number) => ({
    x: view.getFloat32(at, true),
    y: view.getFloat32(at + 4, true),
  });
  const [vertexCount, segmentCount] = [int(0), int(4)];
  const segmentsAt = HEADER_BYTES + vertexCount * VERTEX_BYTES;
  if (view.byteLength < segmentsAt + segmentCount * SEGMENT_BYTES) return null;
  return {
    vertices: Array.from({ length: vertexCount }, (_, index) => {
      const at = HEADER_BYTES + index * VERTEX_BYTES;
      return { styleID: int(at), ...point(at + 4) };
    }),
    segments: Array.from({ length: segmentCount }, (_, index) => {
      const at = segmentsAt + index * SEGMENT_BYTES;
      return {
        styleID: int(at),
        start: int(at + 4),
        tangentStart: point(at + 8),
        end: int(at + 16),
        tangentEnd: point(at + 20),
      };
    }),
  };
}
