import { describe, expect, it } from 'vitest';
import { convertVectorPath } from '@/features/figma-import/convertPath';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import type {
  FigmaBlob,
  FigmaNodeChange,
} from '@/features/figma-import/parseFigFile';
import { treeNode } from './_fixtures';

type Vertex = [x: number, y: number, style?: number];
type Segment = [
  start: number,
  end: number,
  tangentStart?: [number, number],
  tangentEnd?: [number, number],
  style?: number,
];

function networkBlob(vertices: Vertex[], segments: Segment[]): Uint8Array {
  const words: [value: number, float?: boolean][] = [
    [vertices.length],
    [segments.length],
    [0],
  ];
  for (const [x, y, style = 0] of vertices)
    words.push([style], [x, true], [y, true]);
  for (const [start, end, from = [0, 0], to = [0, 0], style = 0] of segments)
    words.push(
      [style],
      [start],
      [from[0], true],
      [from[1], true],
      [end],
      [to[0], true],
      [to[1], true],
    );
  const view = new DataView(new ArrayBuffer(words.length * 4));
  words.forEach(([value, float], index) =>
    float
      ? view.setFloat32(index * 4, value, true)
      : view.setUint32(index * 4, value, true),
  );
  return new Uint8Array(view.buffer);
}

/** The area of some stroke: one triangle. */
const AREA = (() => {
  const view = new DataView(new ArrayBuffer(28));
  [
    [0, 1],
    [9, 2],
    [18, 2],
  ].forEach(([at, tag], index) => {
    view.setUint8(at!, tag!);
    view.setFloat32(at! + 1, index, true);
  });
  return new Uint8Array(view.buffer);
})();

const INK = { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1 };

function vector(
  vertices: Vertex[],
  segments: Segment[],
  fields: Partial<FigmaNodeChange> = {},
  vectorData: Partial<FigmaNodeChange['vectorData']> = {},
): { nc: FigmaNodeChange; blobs: FigmaBlob[] } {
  return {
    nc: {
      size: { x: 10, y: 10 },
      strokePaints: [INK],
      strokeWeight: 2,
      strokeCap: 'ROUND',
      strokeGeometry: [{ commandsBlob: 1 }],
      vectorData: {
        vectorNetworkBlob: 0,
        normalizedSize: { x: 10, y: 10 },
        ...vectorData,
      },
      ...fields,
    } as FigmaNodeChange,
    blobs: [{ bytes: networkBlob(vertices, segments) }, { bytes: AREA }],
  };
}

const CORNER: Vertex[] = [
  [0, 0],
  [10, 0],
  [10, 10],
];
const TWO_SIDES: Segment[] = [
  [0, 1],
  [1, 2],
];
const sourceOf = ({ nc, blobs }: ReturnType<typeof vector>) =>
  convertVectorPath(nc, blobs).geometrySource;

describe('a vector that only has a stroke', () => {
  it('stays the line the designer drew, at the size of the layer', () => {
    const { nc, blobs } = vector(
      [
        [0, 0],
        [5, 5],
      ],
      [[0, 1, [1, 0], [0, -2]]],
      { size: { x: 20, y: 5 } },
    );
    expect(convertVectorPath(nc, blobs)).toEqual({
      geometrySource: 'line',
      path: {
        fillRule: 'nonzero',
        subPaths: [
          {
            closed: false,
            vertices: [
              {
                x: 0,
                y: 0,
                handleIn: null,
                handleOut: { x: 2, y: 0 },
                vertexType: 'asymmetric',
              },
              {
                x: 10,
                y: 2.5,
                handleIn: { x: 0, y: -1 },
                handleOut: null,
                vertexType: 'asymmetric',
              },
            ],
          },
        ],
      },
    });
  });

  it('is a path with a stroke, its caps and no fill', () => {
    const { nc, blobs } = vector(CORNER, TWO_SIDES, { fillPaints: [INK] });
    const { nodes } = convertFigmaTree(
      [treeNode('VECTOR', 'Icon', nc)],
      blobs,
      new Map(),
    );
    const { fills, strokes, path } = nodes[0]!.components;
    expect(path!.subPaths[0]!.vertices).toHaveLength(3);
    expect(fills!.fills).toEqual([]);
    expect(strokes!.strokes).toEqual([
      expect.objectContaining({
        weight: { kind: 'uniform', value: 2 },
        position: 'center',
        dashCap: 'round',
      }),
    ]);
  });

  it('keeps a closed line closed', () => {
    const { nc, blobs } = vector(CORNER, [...TWO_SIDES, [2, 0]]);
    expect(convertVectorPath(nc, blobs).path.subPaths).toMatchObject([
      { closed: true },
    ]);
  });

  it.each([
    [
      'against each other',
      [
        [0, 1],
        [2, 1],
      ],
    ],
    [
      'from the last',
      [
        [1, 2],
        [0, 1],
      ],
    ],
    [
      'away from the corner',
      [
        [1, 0],
        [1, 2],
      ],
    ],
    [
      'backwards',
      [
        [2, 1],
        [1, 0],
      ],
    ],
  ] as [string, Segment[]][])(
    'is one line when its sides are stored %s',
    (_name, segments) => {
      const curved = segments.map(([start, end]): Segment => [
        start,
        end,
        start === 1 ? [0, 2] : undefined,
        end === 1 ? [0, 2] : undefined,
      ]);
      const { nc, blobs } = vector(CORNER, curved);
      const { subPaths } = convertVectorPath(nc, blobs).path;
      expect(subPaths).toHaveLength(1);
      const { closed, vertices } = subPaths[0]!;
      expect(closed).toBe(false);
      const points = vertices.map(({ x, y }) => [x, y]);
      expect([CORNER, CORNER.toReversed()]).toContainEqual(points);
      // Each side keeps its handle at the corner, whichever way it is followed.
      expect(vertices[1]).toMatchObject({
        handleIn: { x: 0, y: 2 },
        handleOut: { x: 0, y: 2 },
      });
    },
  );

  it.each([
    ['a stroke beside the line', { strokeAlign: 'OUTSIDE' }],
    ['dashes', { dashPattern: [4, 2] }],
    ['an arrow at its ends', { strokeCap: 'ARROW_LINES' }],
    ['a gradient', { strokePaints: [{ type: 'GRADIENT_LINEAR' }] }],
    ['round corners between its sides', { strokeJoin: 'ROUND' }],
    ['corners cut off elsewhere', { miterLimit: 10 }],
    ['rounded corners', { cornerRadius: 3 }],
    ['the part of a mask', { mask: true }],
    ['a width that changes along it', { variableWidthPoints: [{ width: 1 }] }],
    ['a brush', { strokeBrushGuid: { sessionID: 1, localID: 2 } }],
    ['a wiggle', { dynamicStrokeSettings: { frequency: 1, wiggle: 2 } }],
    ['scattered marks', { scatterStrokeSettings: { gap: 2 } }],
    ['a stretched mark', { stretchStrokeSettings: { orientation: 'AUTO' } }],
  ])('is the area of its stroke with %s', (_name, fields) => {
    expect(sourceOf(vector(CORNER, TWO_SIDES))).toBe('line');
    expect(
      sourceOf(vector(CORNER, TWO_SIDES, fields as Partial<FigmaNodeChange>)),
    ).toBe('outline');
  });

  it('stays a line with settings that say nothing', () => {
    const nothing = {
      variableWidthPoints: [],
      dynamicStrokeSettings: {},
    } as Partial<FigmaNodeChange>;
    expect(sourceOf(vector(CORNER, TWO_SIDES, nothing))).toBe('line');
  });

  it('does not mind a join between two sides in one line', () => {
    const straight: Vertex[] = [
      [0, 0],
      [5, 0],
      [10, 0],
    ];
    expect(sourceOf(vector(straight, TWO_SIDES, { strokeJoin: 'ROUND' }))).toBe(
      'line',
    );
    // A curve that leaves a point the way it came in.
    const curve: Segment[] = [
      [0, 1, [0, 3], [-3, 0]],
      [1, 2, [3, 0], [0, 3]],
    ];
    expect(sourceOf(vector(CORNER, curve, { strokeJoin: 'ROUND' }))).toBe(
      'line',
    );
  });

  it.each([
    ['another cap at one end', { strokeCap: 'NONE' }, 0],
    ['one rounded corner', { cornerRadius: 2 }, 1],
    ['one round join', { strokeJoin: 'ROUND' }, 1],
  ])('is the area of its stroke with %s', (_name, style, at) => {
    const vertices = CORNER.map(([x, y], index): Vertex => [
      x,
      y,
      index === at ? 7 : 0,
    ]);
    const styled = (table: object[]) =>
      sourceOf(
        vector(vertices, TWO_SIDES, {}, { styleOverrideTable: table as never }),
      );
    expect(styled([{ styleID: 7, handleMirroring: 'ANGLE' }])).toBe('line');
    expect(styled([{ styleID: 7, ...style }])).toBe('outline');
  });

  it('is the area of its stroke where lines branch, or a point has no length', () => {
    expect(
      sourceOf(
        vector(
          [...CORNER, [0, 10]],
          [
            [0, 1],
            [1, 2],
            [1, 3],
          ],
        ),
      ),
    ).toBe('outline');
    expect(
      sourceOf(
        vector(
          [
            [3, 3],
            [3, 3],
          ],
          [[0, 1]],
        ),
      ),
    ).toBe('outline');
  });

  it('survives a network that is cut short or names points it does not have', () => {
    const cut = vector(CORNER, TWO_SIDES);
    cut.blobs[0] = { bytes: cut.blobs[0]!.bytes!.slice(0, 60) };
    expect(sourceOf(cut)).toBe('outline');
    expect(sourceOf(vector(CORNER, [[0, 9]]))).toBe('outline');
  });
});
