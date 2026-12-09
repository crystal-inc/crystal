import { perSideValue, uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { createNode } from '@repo/engine/nodes';
import { borderRegion } from '@repo/engine/geometry';
import type { SubPath } from '@repo/engine/nodes';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import {
  HEADER_SIZE,
  RECORD_TAG_V2_SIZE,
  UPSERT_CORE_SIZE,
  STROKE_POSITIONS,
  STROKE_CAPS,
  PAINT_TYPES,
  BLEND_MODES,
  VERTEX_TYPES,
  FILL_RULES,
  HANDLE_FLAG_IN,
  HANDLE_FLAG_OUT,
} from '../../../src/render-core/generated/deltaLayoutV2';

/** Section byte range of the FIRST record's strokes section, when strokes is the
 *  only section (fills omitted): CORE ends at `HEADER + TAG + CORE`; the section
 *  count u16 precedes the first stroke record. */
const SECTIONS_OFF = HEADER_SIZE + RECORD_TAG_V2_SIZE + UPSERT_CORE_SIZE; // 84
const STROKE_RECORD_OFF = SECTIONS_OFF + 2; // + section count u16

const fr = (n: number): number => Math.fround(n);

interface DecVertex {
  x: number;
  y: number;
  handleIn: { x: number; y: number } | null;
  handleOut: { x: number; y: number } | null;
  vertexType: number;
}
interface DecSubPath {
  closed: boolean;
  vertices: DecVertex[];
}

/** Map an engine `SubPath` to the f32-rounded decoded shape the wire round-trips. */
function subPathToDecoded(sub: SubPath): DecSubPath {
  return {
    closed: sub.closed,
    vertices: sub.vertices.map((v) => ({
      x: fr(v.x),
      y: fr(v.y),
      handleIn: v.handleIn
        ? { x: fr(v.handleIn.x), y: fr(v.handleIn.y) }
        : null,
      handleOut: v.handleOut
        ? { x: fr(v.handleOut.x), y: fr(v.handleOut.y) }
        : null,
      vertexType: VERTEX_TYPES[v.vertexType],
    })),
  };
}

/** Read the per-side flag @18 + (when set) the trailing border path block that
 *  follows the stroke's paint (encodePath layout). Solid paint only. */
function readStrokeBorder(view: DataView): {
  perSideFlag: number;
  fillRule: number | null;
  border: DecSubPath[] | null;
} {
  const perSideFlag = view.getUint8(STROKE_RECORD_OFF + 18);
  const dashCount = view.getUint16(STROKE_RECORD_OFF + 16, true);
  let off = STROKE_RECORD_OFF + 20 + dashCount * 4;
  // Paint (solid): type u8 + rgba u32.
  const paintType = view.getUint8(off);
  if (paintType !== PAINT_TYPES.solid)
    throw new Error('test expects solid paint');
  off += 5;
  if (perSideFlag === 0) return { perSideFlag, fillRule: null, border: null };

  const fillRule = view.getUint8(off);
  const subPathCount = view.getUint16(off + 2, true);
  off += 4;
  const border: DecSubPath[] = [];
  for (let i = 0; i < subPathCount; i++) {
    const closed = view.getUint8(off) !== 0;
    const vc = view.getUint16(off + 2, true);
    off += 4;
    const vertices: DecVertex[] = [];
    for (let j = 0; j < vc; j++) {
      const x = view.getFloat32(off, true);
      const y = view.getFloat32(off + 4, true);
      const hi = {
        x: view.getFloat32(off + 8, true),
        y: view.getFloat32(off + 12, true),
      };
      const ho = {
        x: view.getFloat32(off + 16, true),
        y: view.getFloat32(off + 20, true),
      };
      const vertexType = view.getUint8(off + 24);
      const flags = view.getUint8(off + 25);
      off += 28;
      vertices.push({
        x,
        y,
        handleIn: (flags & HANDLE_FLAG_IN) !== 0 ? hi : null,
        handleOut: (flags & HANDLE_FLAG_OUT) !== 0 ? ho : null,
        vertexType,
      });
    }
    border.push({ closed, vertices });
  }
  return { perSideFlag, fillRule, border };
}

describe('DeltaSerializerV2 — per-side stroke border contour', () => {
  it('transports the borderRegion contour + a per-side flag for a per-side rect stroke', () => {
    const graph = createStandaloneSceneGraph();
    const weight = perSideValue({ top: 10, right: 2, bottom: 4, left: 6 });
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
      cornerRadius: { cornerRadius: uniformValue(8) },
      fills: { fills: [] },
      strokes: {
        strokes: [
          {
            paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
            weight,
            opacity: 1,
            position: 'outside',
            visible: true,
          },
        ],
      },
    });
    graph.addNode(rect);

    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
    const view = new DataView(serializer.serializeBulk());

    const { perSideFlag, fillRule, border } = readStrokeBorder(view);

    expect(perSideFlag).toBe(1);
    expect(fillRule).toBe(FILL_RULES.evenodd);

    const expected = borderRegion(
      { width: 120, height: 80 },
      { topLeft: 8, topRight: 8, bottomRight: 8, bottomLeft: 8 },
      weight,
      'outside',
    ).map(subPathToDecoded);

    expect(expected).toHaveLength(2); // [outer, inner]
    expect(border).toEqual(expected);
  });

  it('leaves a UNIFORM stroke record byte-identical (flag 0, scalar width, no contour)', () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      fills: { fills: [] },
      strokes: {
        strokes: [
          {
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            weight: uniformValue(4),
            opacity: 1,
            position: 'inside',
            visible: true,
          },
        ],
      },
    });
    graph.addNode(rect);

    const serializer = new DeltaSerializerV2(graph, new LocalScene(graph));
    const buf = serializer.serializeBulk();

    // The strokes section = count u16 + one 25-byte stroke record = 27 bytes.
    const actual = new Uint8Array(buf.slice(SECTIONS_OFF, SECTIONS_OFF + 27));

    // Independently-built golden of the pre-change stroke layout: byte @18 is 0
    // (the former _pad byte, now the per-side flag) so uniform is unchanged.
    const expected = new Uint8Array(27);
    const dv = new DataView(expected.buffer);
    dv.setUint16(0, 1, true); // section count
    const r = 2; // stroke record start
    dv.setUint8(r + 0, 1); // visible
    dv.setUint8(r + 1, BLEND_MODES.normal);
    dv.setUint8(r + 2, STROKE_POSITIONS.inside);
    dv.setUint8(r + 3, STROKE_CAPS.butt);
    dv.setFloat32(r + 4, 1, true); // opacity
    dv.setFloat32(r + 8, 4, true); // width (scalar)
    dv.setFloat32(r + 12, 0, true); // phase
    dv.setUint16(r + 16, 0, true); // dashCount
    dv.setUint8(r + 18, 0); // per-side flag (0 = uniform)
    dv.setUint8(r + 19, 0); // pad
    dv.setUint8(r + 20, PAINT_TYPES.solid);
    dv.setUint32(r + 21, 0x000000ff >>> 0, true); // straight-alpha black

    expect(actual).toEqual(expected);
    // The whole buffer is exactly HEADER + TAG + CORE + section (no border block).
    expect(buf.byteLength).toBe(SECTIONS_OFF + 27);
  });
});
