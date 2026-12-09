import type { PathVertex, SubPath } from '@repo/engine/nodes';

/**
 * Decode Figma's `fillGeometry[].commandsBlob` — the flattened render path —
 * into the engine's `SubPath[]` (vertex + relative-bezier-handle model).
 *
 * Blob format (little-endian), verified clean against the full .fig corpus:
 *
 *   stream of [u8 tag][f32 coords…]
 *     0 = CLOSE   (0 floats)  — closes the current subpath
 *     1 = MOVE_TO (2 floats)  — starts a new subpath at (x, y)
 *     2 = LINE_TO (2 floats)  — straight segment to (x, y)
 *     3 = QUAD_TO (4 floats)  — quadratic to (x, y) via control (cx, cy)
 *     4 = CUBIC_TO(6 floats)  — cubic to (x, y) via controls (c1, c2)
 *
 * Handles are stored RELATIVE to their vertex (matching the SVG importer and
 * the renderer's convention): a vertex's `handleOut` is the outgoing control
 * point minus the vertex; the next vertex's `handleIn` is the incoming control
 * point minus that vertex. An unknown tag stops decoding and returns whatever
 * was parsed so a malformed blob can never crash the import.
 */
export function decodeVectorCommands(bytes: Uint8Array): SubPath[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const subPaths: SubPath[] = [];
  let current: PathVertex[] | null = null;
  let o = 0;

  const f = (i: number): number => dv.getFloat32(i, true);

  while (o < bytes.length) {
    const tag = bytes[o]!;
    o += 1;

    switch (tag) {
      case 1: {
        // MOVE_TO — start a new subpath
        if (current && current.length > 0)
          subPaths.push({ vertices: current, closed: false });
        current = [vertex(f(o), f(o + 4))];
        o += 8;
        break;
      }
      case 2: {
        // LINE_TO
        if (!current) current = [];
        current.push(vertex(f(o), f(o + 4)));
        o += 8;
        break;
      }
      case 4: {
        // CUBIC_TO — c1, c2, end
        if (!current) current = [];
        const c1x = f(o),
          c1y = f(o + 4);
        const c2x = f(o + 8),
          c2y = f(o + 12);
        const x = f(o + 16),
          y = f(o + 20);
        o += 24;
        const prev = current[current.length - 1];
        if (prev) prev.handleOut = { x: c1x - prev.x, y: c1y - prev.y };
        const v = vertex(x, y);
        v.handleIn = { x: c2x - x, y: c2y - y };
        current.push(v);
        break;
      }
      case 3: {
        // QUAD_TO — control, end (raised to cubic)
        if (!current) current = [];
        const qcx = f(o),
          qcy = f(o + 4);
        const x = f(o + 8),
          y = f(o + 12);
        o += 16;
        const prev = current[current.length - 1];
        const sx = prev?.x ?? x,
          sy = prev?.y ?? y;
        const c1x = sx + (2 / 3) * (qcx - sx),
          c1y = sy + (2 / 3) * (qcy - sy);
        const c2x = x + (2 / 3) * (qcx - x),
          c2y = y + (2 / 3) * (qcy - y);
        if (prev) prev.handleOut = { x: c1x - prev.x, y: c1y - prev.y };
        const v = vertex(x, y);
        v.handleIn = { x: c2x - x, y: c2y - y };
        current.push(v);
        break;
      }
      case 0: {
        // CLOSE
        if (current && current.length > 0) {
          subPaths.push({ vertices: current, closed: true });
          current = null;
        }
        break;
      }
      default: // unknown tag — stop decoding, keep what we have
        o = bytes.length;
        break;
    }
  }

  if (current && current.length > 0)
    subPaths.push({ vertices: current, closed: false });
  return subPaths;
}

function vertex(x: number, y: number): PathVertex {
  return { x, y, handleIn: null, handleOut: null, vertexType: 'asymmetric' };
}
