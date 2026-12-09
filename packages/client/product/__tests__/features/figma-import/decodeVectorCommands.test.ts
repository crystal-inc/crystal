import { describe, it, expect } from 'vitest';
import { decodeVectorCommands } from '@/features/figma-import/decodeVectorCommands';

/**
 * Figma's `fillGeometry[].commandsBlob` is a flat command stream:
 *   [u8 tag][f32 LE coords…]   tag 0=CLOSE(0) 1=MOVE(2) 2=LINE(2) 3=QUAD(4) 4=CUBIC(6)
 * Verified against the real .fig corpus: all 568 geometry blobs decode clean
 * with this arity map.
 */

/** Build a commands blob from [tag, ...floats] tuples. */
function blob(...cmds: number[][]): Uint8Array {
  const size = cmds.reduce((n, c) => n + 1 + (c.length - 1) * 4, 0);
  const bytes = new Uint8Array(size);
  const dv = new DataView(bytes.buffer);
  let o = 0;
  for (const [tag, ...floats] of cmds) {
    bytes[o++] = tag!;
    for (const f of floats) {
      dv.setFloat32(o, f, true);
      o += 4;
    }
  }
  return bytes;
}

const MOVE = 1,
  LINE = 2,
  CUBIC = 4,
  CLOSE = 0;

describe('decodeVectorCommands', () => {
  it('decodes move/line/cubic/close into one closed subpath with relative handles', () => {
    const bytes = blob(
      [MOVE, 10, 20],
      [LINE, 30, 20],
      [CUBIC, 40, 20, 50, 30, 50, 40], // c1=(40,20) c2=(50,30) end=(50,40)
      [CLOSE],
    );

    const subPaths = decodeVectorCommands(bytes);

    expect(subPaths).toHaveLength(1);
    const { vertices, closed } = subPaths[0]!;
    expect(closed).toBe(true);
    expect(vertices).toHaveLength(3);

    // v0 — move target, no handles
    expect(vertices[0]).toMatchObject({
      x: 10,
      y: 20,
      handleIn: null,
      handleOut: null,
    });
    // v1 — line target; cubic that follows sets its handleOut = c1 - v1 (relative)
    expect(vertices[1]).toMatchObject({
      x: 30,
      y: 20,
      handleIn: null,
      handleOut: { x: 10, y: 0 },
    });
    // v2 — cubic end; handleIn = c2 - v2 (relative)
    expect(vertices[2]).toMatchObject({
      x: 50,
      y: 40,
      handleIn: { x: 0, y: -10 },
      handleOut: null,
    });
  });

  it('splits into multiple subpaths at each MOVE (open when not closed)', () => {
    const bytes = blob(
      [MOVE, 0, 0],
      [LINE, 10, 0],
      [MOVE, 0, 50],
      [LINE, 10, 50],
      [CLOSE],
    );
    const subPaths = decodeVectorCommands(bytes);
    expect(subPaths).toHaveLength(2);
    expect(subPaths[0]).toMatchObject({ closed: false });
    expect(subPaths[0]!.vertices.map((v) => [v.x, v.y])).toEqual([
      [0, 0],
      [10, 0],
    ]);
    expect(subPaths[1]).toMatchObject({ closed: true });
    expect(subPaths[1]!.vertices.map((v) => [v.x, v.y])).toEqual([
      [0, 50],
      [10, 50],
    ]);
  });

  it('returns no subpaths for an empty blob', () => {
    expect(decodeVectorCommands(new Uint8Array(0))).toEqual([]);
  });

  it('raises a quadratic to a cubic using the 2/3 control-point rule', () => {
    // start (0,0) → quad control (30,30) → end (60,0)
    const bytes = blob([MOVE, 0, 0], [3 /* QUAD */, 30, 30, 60, 0]);
    const subPaths = decodeVectorCommands(bytes);
    const [start, end] = subPaths[0]!.vertices;
    // cp1 = start + 2/3*(ctrl - start) = (20, 20) → relative handleOut (20, 20)
    expect(start!.handleOut).toEqual({ x: 20, y: 20 });
    // cp2 = end + 2/3*(ctrl - end) = (40, 20) → relative handleIn (40-60, 20-0) = (-20, 20)
    expect(end!.handleIn).toEqual({ x: -20, y: 20 });
  });
});
