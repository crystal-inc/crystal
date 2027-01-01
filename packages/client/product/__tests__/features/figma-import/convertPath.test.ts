import { describe, it, expect } from 'vitest';
import {
  convertPath,
  convertVectorPath,
} from '@/features/figma-import/convertPath';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import type {
  FigmaBlob,
  FigmaNodeChange,
  FigmaVectorData,
} from '@/features/figma-import/parseFigFile';
import { treeNode } from './_fixtures';

/** Build a commandsBlob from [tag, ...floats] tuples (tag 1=MOVE 2=LINE 0=CLOSE). */
function cmdBlob(...cmds: number[][]): Uint8Array {
  const size = cmds.reduce((n, c) => n + 1 + (c.length - 1) * 4, 0);
  const bytes = new Uint8Array(size);
  const dv = new DataView(bytes.buffer);
  let o = 0;
  for (const [tag, ...fl] of cmds) {
    bytes[o++] = tag!;
    for (const f of fl) {
      dv.setFloat32(o, f, true);
      o += 4;
    }
  }
  return bytes;
}

describe('convertPath', () => {
  it('returns empty subPaths when vectorData is missing', () => {
    const result = convertPath(undefined);
    expect(result.subPaths).toEqual([]);
    expect(result.fillRule).toBe('nonzero');
  });

  it('converts a single straight-line subpath', () => {
    const vd: FigmaVectorData = {
      vertices: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      segments: [{ start: 0, end: 1 }],
    };
    const result = convertPath(vd);
    expect(result.subPaths).toHaveLength(1);
    expect(result.subPaths[0].vertices).toHaveLength(2);
    expect(result.subPaths[0].vertices[0]).toMatchObject({
      x: 0,
      y: 0,
      handleIn: null,
      handleOut: null,
    });
    expect(result.subPaths[0].closed).toBe(false);
  });

  it('converts a closed bezier subpath', () => {
    const vd: FigmaVectorData = {
      vertices: [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ],
      segments: [
        {
          start: 0,
          end: 1,
          tangentStart: { x: 2, y: 0 },
          tangentEnd: { x: -2, y: 0 },
        },
        { start: 1, end: 2 },
        { start: 2, end: 0 },
      ],
    };
    const result = convertPath(vd);
    expect(result.subPaths).toHaveLength(1);
    expect(result.subPaths[0].closed).toBe(true);
    expect(result.subPaths[0].vertices[0].handleOut).toEqual({ x: 2, y: 0 });
    expect(result.subPaths[0].vertices[1].handleIn).toEqual({ x: -2, y: 0 });
  });

  it('closes a contour across reversed curves and keeps handles on their vertices', () => {
    const vertices = [
      { x: 0, y: 156 },
      { x: 110, y: 0 },
      { x: 220, y: 156 },
    ];
    const tangentStart = { x: 0, y: -70 };
    const tangentEnd = { x: 55, y: 0 };
    const { subPaths } = convertPath({
      vertices,
      segments: [
        { start: 0, end: 1 },
        { start: 2, end: 1, tangentStart, tangentEnd },
        { start: 2, end: 0 },
      ],
    });
    expect(subPaths).toHaveLength(1);
    expect(subPaths[0].closed).toBe(true);
    expect(subPaths[0].vertices).toMatchObject([
      { ...vertices[0], handleIn: null, handleOut: null },
      { ...vertices[1], handleIn: null, handleOut: tangentEnd },
      { ...vertices[2], handleIn: tangentStart, handleOut: null },
    ]);
  });

  it('uses the correct handle when the closing edge also runs backwards', () => {
    const tangentStart = { x: 2, y: 3 };
    const { subPaths } = convertPath({
      vertices: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 0, y: 10 },
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 2, end: 1 },
        { start: 0, end: 2, tangentStart },
      ],
    });
    expect(subPaths).toHaveLength(1);
    expect(subPaths[0].closed).toBe(true);
    expect(subPaths[0].vertices[0].handleIn).toEqual(tangentStart);
  });

  it('does not guess which incoming edge to reverse at a branch', () => {
    const { subPaths } = convertPath({
      vertices: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 2, y: 0 },
        { x: 1, y: 1 },
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 2, end: 1 },
        { start: 3, end: 1 },
      ],
    });
    expect(subPaths.map((path) => path.vertices.length)).toEqual([2, 2, 2]);
  });

  it('keeps a reversed spur from consuming the loop at a branch', () => {
    const vertices = [
      { x: 0, y: 20 },
      { x: 10, y: 50 },
      { x: 100, y: 50 },
      { x: 120, y: 0 },
      { x: 120, y: 100 },
    ];
    const { subPaths } = convertPath({
      vertices,
      segments: [
        { start: 0, end: 1 },
        { start: 2, end: 1 },
        { start: 2, end: 3 },
        { start: 3, end: 4 },
        { start: 4, end: 2 },
      ],
    });
    expect(subPaths).toMatchObject([
      { closed: false, vertices: [vertices[0], vertices[1]] },
      { closed: false, vertices: [vertices[2], vertices[1]] },
      { closed: true, vertices: vertices.slice(2) },
    ]);
  });

  it('maps EVENODD windingRule to evenodd fillRule', () => {
    const vd: FigmaVectorData = {
      vertices: [{ x: 0, y: 0 }],
      segments: [],
      regions: [{ loops: [[0]], windingRule: 'EVENODD' }],
    };
    expect(convertPath(vd).fillRule).toBe('evenodd');
  });

  it('splits disconnected segments into separate subpaths', () => {
    // Two unrelated edges: (0,0)→(1,0) and (5,5)→(6,5). The walker cannot
    // chain them, so each ends up as its own open subpath.
    const vd: FigmaVectorData = {
      vertices: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 5, y: 5 },
        { x: 6, y: 5 },
      ],
      segments: [
        { start: 0, end: 1 },
        { start: 2, end: 3 },
      ],
    };
    const result = convertPath(vd);
    expect(result.subPaths).toHaveLength(2);
    expect(result.subPaths.every((sp) => !sp.closed)).toBe(true);
  });

  it('drops segments referencing out-of-range vertex indices (start overshoot)', () => {
    const vd: FigmaVectorData = {
      vertices: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ],
      segments: [
        { start: 5, end: 1 }, // start out of range: drop
        { start: 0, end: 1 }, // valid
      ],
    };
    const result = convertPath(vd);
    expect(result.subPaths).toHaveLength(1);
    expect(
      result.subPaths[0].vertices.every(
        (v) => Number.isFinite(v.x) && Number.isFinite(v.y),
      ),
    ).toBe(true);
  });

  it('drops segments with negative vertex indices', () => {
    const vd: FigmaVectorData = {
      vertices: [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
      ],
      segments: [
        { start: -1, end: 0 }, // negative: drop
        { start: 0, end: 1 }, // valid
      ],
    };
    const result = convertPath(vd);
    expect(result.subPaths).toHaveLength(1);
  });

  it('returns empty result when every segment is out of range', () => {
    const vd: FigmaVectorData = {
      vertices: [{ x: 0, y: 0 }],
      segments: [
        { start: 5, end: 7 },
        { start: 10, end: 12 },
      ],
    };
    expect(convertPath(vd).subPaths).toEqual([]);
  });
});

describe('convertPath: node routing', () => {
  it('VECTOR without children becomes a path node with subPaths', () => {
    const vector = treeNode('VECTOR', 'Icon', {
      size: { x: 24, y: 24 },
      vectorData: {
        vertices: [
          { x: 0, y: 0 },
          { x: 24, y: 0 },
          { x: 12, y: 24 },
        ],
        segments: [
          { start: 0, end: 1 },
          { start: 1, end: 2 },
          { start: 2, end: 0 },
        ],
      },
    });

    const { nodes } = convertFigmaTree([vector], [], new Map());
    const pathNode = nodes.find((n) => n.type === 'path');
    expect(pathNode, 'VECTOR must produce a path node').toBeDefined();
    expect(pathNode?.components.path?.subPaths).toHaveLength(1);
    expect(pathNode?.components.path?.subPaths[0].closed).toBe(true);
  });
});

describe('convertVectorPath (blob-backed geometry)', () => {
  const triangle = () => cmdBlob([1, 0, 0], [2, 10, 0], [2, 0, 10], [0]);

  it('decodes fillGeometry commandsBlob and reports source "fill"', () => {
    const nc: FigmaNodeChange = {
      fillGeometry: [{ commandsBlob: 0, windingRule: 'NONZERO' }],
    };
    const blobs: FigmaBlob[] = [{ bytes: triangle() }];
    const { path, geometrySource } = convertVectorPath(nc, blobs);
    expect(geometrySource).toBe('fill');
    expect(path.subPaths).toHaveLength(1);
    expect(path.subPaths[0]!.closed).toBe(true);
    expect(path.subPaths[0]!.vertices.map((v) => [v.x, v.y])).toEqual([
      [0, 0],
      [10, 0],
      [0, 10],
    ]);
  });

  it('falls back to strokeGeometry when there is no fill, reporting source "outline"', () => {
    const nc = {
      strokeGeometry: [{ commandsBlob: 0 }],
    } as unknown as FigmaNodeChange;
    const blobs: FigmaBlob[] = [{ bytes: triangle() }];
    const { path, geometrySource } = convertVectorPath(nc, blobs);
    expect(geometrySource).toBe('outline');
    expect(path.subPaths).toHaveLength(1);
  });

  it('prefers fillGeometry over strokeGeometry when both exist', () => {
    const nc = {
      fillGeometry: [{ commandsBlob: 0 }],
      strokeGeometry: [{ commandsBlob: 1 }],
    } as unknown as FigmaNodeChange;
    const blobs: FigmaBlob[] = [
      { bytes: triangle() },
      { bytes: cmdBlob([1, 5, 5], [2, 6, 6]) },
    ];
    const { geometrySource } = convertVectorPath(nc, blobs);
    expect(geometrySource).toBe('fill');
  });

  it('reports source "none" with empty geometry when neither is present', () => {
    const { path, geometrySource } = convertVectorPath({}, []);
    expect(geometrySource).toBe('none');
    expect(path.subPaths).toEqual([]);
  });
});

describe('star / regular-polygon → path', () => {
  // A pentagon-ish closed outline: Figma flattens a STAR/REGULAR_POLYGON's
  // parametric shape into fillGeometry exactly like a VECTOR, so the same
  // command-blob decode applies. The exact shape is irrelevant to the routing.
  const pentagonBlob = () =>
    cmdBlob([1, 12, 0], [2, 24, 9], [2, 19, 24], [2, 5, 24], [2, 0, 9], [0]);

  it('maps a STAR node to a path via its fillGeometry (was flattened to rect)', () => {
    const star = treeNode('STAR', 'Star 1', {
      size: { x: 24, y: 24 },
      fillGeometry: [{ commandsBlob: 0, windingRule: 'NONZERO' }],
    });
    const { nodes } = convertFigmaTree(
      [star],
      [{ bytes: pentagonBlob() }],
      new Map(),
    );
    const node = nodes.find((n) => n.name === 'Star 1');
    expect(node?.type, 'STAR must become an editable path, not a rect').toBe(
      'path',
    );
    expect(node?.components.path?.subPaths.length).toBeGreaterThan(0);
    expect(node?.components.path?.subPaths[0]!.closed).toBe(true);
  });

  it('maps a REGULAR_POLYGON node to a path via its fillGeometry', () => {
    const polygon = treeNode('REGULAR_POLYGON', 'Polygon 1', {
      size: { x: 24, y: 24 },
      fillGeometry: [{ commandsBlob: 0, windingRule: 'NONZERO' }],
    });
    const { nodes } = convertFigmaTree(
      [polygon],
      [{ bytes: pentagonBlob() }],
      new Map(),
    );
    const node = nodes.find((n) => n.name === 'Polygon 1');
    expect(
      node?.type,
      'REGULAR_POLYGON must become an editable path, not a rect',
    ).toBe('path');
    expect(node?.components.path?.subPaths.length).toBeGreaterThan(0);
  });
});

describe('arc ellipse → path', () => {
  const triangleBlob = () => cmdBlob([1, 0, 0], [2, 10, 0], [2, 0, 10], [0]);
  const FULL_DISC = {
    startingAngle: 0,
    endingAngle: Math.PI * 2,
    innerRadius: 0,
  };

  it('routes a donut/arc ellipse (innerRadius>0) to a path using its fillGeometry', () => {
    const ellipse = treeNode('ELLIPSE', 'Progress ring', {
      arcData: { startingAngle: 0, endingAngle: Math.PI, innerRadius: 0.8 },
      fillGeometry: [{ commandsBlob: 0, windingRule: 'NONZERO' }],
    });
    const { nodes } = convertFigmaTree(
      [ellipse],
      [{ bytes: triangleBlob() }],
      new Map(),
    );
    const node = nodes.find((n) => n.name === 'Progress ring');
    expect(node?.type, 'arc ellipse must become a path').toBe('path');
    expect(node?.components.path?.subPaths.length).toBeGreaterThan(0);
  });

  it('keeps a full-disc ellipse (full sweep, innerRadius 0) as an ellipse', () => {
    const ellipse = treeNode('ELLIPSE', 'Full circle', {
      arcData: FULL_DISC,
      fillGeometry: [{ commandsBlob: 0 }],
    });
    const { nodes } = convertFigmaTree(
      [ellipse],
      [{ bytes: triangleBlob() }],
      new Map(),
    );
    const node = nodes.find((n) => n.name === 'Full circle');
    expect(node?.type).toBe('ellipse');
  });

  it('keeps an ellipse with no arcData as an ellipse', () => {
    const ellipse = treeNode('ELLIPSE', 'Plain', {});
    const { nodes } = convertFigmaTree([ellipse], [], new Map());
    expect(nodes.find((n) => n.name === 'Plain')?.type).toBe('ellipse');
  });
});
