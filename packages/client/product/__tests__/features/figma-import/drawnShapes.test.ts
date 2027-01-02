import { describe, expect, it } from 'vitest';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { decodeVectorNetwork } from '@/features/figma-import/decodeVectorNetwork';
import { treeNode } from './_fixtures';

// Figma's clipboard leaves the flattened outlines out, so these layers have none.

type Line = readonly [from: number, to: number, ...handles: number[]];
function network(
  points: readonly (readonly [x: number, y: number, style?: number])[],
  lines: readonly Line[],
  regions: readonly { nonzero: boolean; loops: number[][] }[] = [],
): Uint8Array {
  const words: ['u' | 'f', number][] = [];
  const u = (...values: number[]) =>
    values.forEach((value) => words.push(['u', value]));
  const f = (...values: number[]) =>
    values.forEach((value) => words.push(['f', value]));
  u(points.length, lines.length, regions.length);
  for (const [x, y, style = 0] of points) {
    u(style);
    f(x, y);
  }
  for (const [from, to, ax = 0, ay = 0, bx = 0, by = 0] of lines) {
    u(0, from);
    f(ax, ay);
    u(to);
    f(bx, by);
  }
  for (const { nonzero, loops } of regions) {
    u(nonzero ? 1 : 0, loops.length);
    for (const loop of loops) u(loop.length, ...loop);
  }
  const view = new DataView(new ArrayBuffer(words.length * 4));
  words.forEach(([kind, value], i) =>
    kind === 'u'
      ? view.setUint32(i * 4, value, true)
      : view.setFloat32(i * 4, value, true),
  );
  return new Uint8Array(view.buffer);
}

const paint = {
  type: 'SOLID',
  color: { r: 1, g: 0, b: 0, a: 1 },
  visible: true,
};
function draw(bytes: Uint8Array, more: object = {}) {
  const { nodes } = convertFigmaTree(
    [
      treeNode('VECTOR', 'Icon', {
        size: { x: 20, y: 10 },
        vectorData: { vectorNetworkBlob: 0, normalizedSize: { x: 10, y: 10 } },
        fillPaints: [paint],
        strokePaints: [paint],
        strokeWeight: 2,
        strokeAlign: 'INSIDE',
        ...more,
      }),
    ],
    [{ bytes }],
    new Map(),
  );
  const { path, fills, strokes } = nodes[0]!.components;
  return {
    fillRule: path!.fillRule,
    lines: path!.subPaths.map(({ vertices, closed }) => ({
      closed,
      points: vertices.map(({ x, y }) => [x, y]),
    })),
    vertices: path!.subPaths.flatMap(({ vertices }) => vertices),
    fills: fills!.fills.length,
    strokes: strokes!.strokes.map(({ position }) => position),
  };
}

describe('a vector as it was drawn', () => {
  it('joins lines that meet, whichever way each was drawn, at the size of the layer', () => {
    const shape = draw(
      network(
        [
          [0, 0],
          [5, 5],
          [10, 0],
        ],
        [
          [0, 1],
          [2, 1],
        ],
      ),
    );
    expect(shape.lines).toEqual([
      {
        closed: false,
        points: [
          [0, 0],
          [10, 5],
          [20, 0],
        ],
      },
    ]);
    // Nothing is enclosed: a fill would close the line and paint a triangle.
    expect([shape.fills, shape.strokes]).toEqual([0, ['center']]);
  });

  it('closes what its regions enclose and keeps the handles of a turned line', () => {
    const shape = draw(
      network(
        [
          [0, 0],
          [10, 0],
          [5, 10],
        ],
        [
          [0, 1],
          [2, 1, 1, 0, 0, 2],
          [2, 0],
        ],
        [{ nonzero: false, loops: [[0, 1, 2]] }],
      ),
    );
    expect(shape.lines).toEqual([
      {
        closed: true,
        points: [
          [0, 0],
          [20, 0],
          [10, 10],
        ],
      },
    ]);
    expect(shape.vertices[1]).toMatchObject({
      handleIn: null,
      handleOut: { x: 0, y: 2 },
    });
    expect(shape.vertices[2]).toMatchObject({ handleIn: { x: 2, y: 0 } });
    expect([shape.fillRule, shape.fills, shape.strokes]).toEqual([
      'evenodd',
      1,
      ['inside'],
    ]);
  });

  it('starts a line of its own at a fork', () => {
    const points = [
      [5, 5],
      [0, 0],
      [10, 0],
      [5, 10],
    ] as const;
    const shape = draw(
      network(points, [
        [0, 1],
        [0, 2],
        [3, 0],
      ]),
    );
    expect(shape.lines.map(({ points }) => points.length)).toEqual([2, 2, 2]);
  });

  it('draws the head of an arrow only at the end that has one', () => {
    const { lines } = draw(
      network(
        [
          [0, 5],
          [10, 5, 1],
        ],
        [[0, 1]],
      ),
      {
        vectorData: {
          vectorNetworkBlob: 0,
          normalizedSize: { x: 10, y: 10 },
          styleOverrideTable: [{ styleID: 1, strokeCap: 'ARROW_LINES' }],
        },
      },
    );
    expect(lines.map(({ points }) => points)).toEqual([
      [
        [0, 5],
        [20, 5],
      ],
      [
        [14, -1],
        [20, 5],
        [14, 11],
      ],
    ]);
  });

  it('turns the head of an arrow the way its line arrives', () => {
    const { lines } = draw(
      network(
        [
          [0, 0],
          [10, 0, 1],
        ],
        // Straight down onto the tip, though that end has no handle of its own.
        [[0, 1, 10, 10]],
      ),
      {
        size: { x: 10, y: 10 },
        vectorData: {
          vectorNetworkBlob: 0,
          normalizedSize: { x: 10, y: 10 },
          styleOverrideTable: [{ styleID: 1, strokeCap: 'ARROW_LINES' }],
        },
      },
    );
    expect(lines[1]!.points).toEqual([
      [4, 6],
      [10, 0],
      [16, 6],
    ]);
  });

  it('fills only what is enclosed, not an open line beside it', () => {
    const shape = draw(
      network(
        [
          [0, 0],
          [2, 0],
          [0, 2],
          [5, 5],
          [7, 8],
          [10, 5],
        ],
        [
          [0, 1],
          [1, 2],
          [2, 0],
          [3, 4],
          [4, 5],
        ],
        [{ nonzero: true, loops: [[0, 1, 2]] }],
      ),
    );
    expect(shape.lines.map(({ closed, points }) => [closed, points])).toEqual([
      [
        true,
        [
          [0, 0],
          [4, 0],
          [0, 2],
        ],
      ],
      // There and back, so it encloses nothing.
      [
        true,
        [
          [10, 5],
          [14, 8],
          [20, 5],
          [14, 8],
        ],
      ],
    ]);
    expect([shape.fills, shape.strokes]).toEqual([1, ['center']]);
  });

  it('refuses what does not read as a network', () => {
    const sound = network(
      [
        [0, 0],
        [1, 1],
      ],
      [[0, 1]],
    );
    expect(decodeVectorNetwork(sound)).not.toBeNull();
    for (let length = 0; length < sound.length; length++)
      expect(
        decodeVectorNetwork(sound.slice(0, length)),
        `${length}`,
      ).toBeNull();
    expect(decodeVectorNetwork(network([[0, 0]], [[0, 7]]))).toBeNull();
    expect(decodeVectorNetwork(network([[NaN, 0]], []))).toBeNull();
    const endless = sound.slice();
    new DataView(endless.buffer).setUint32(0, 0xffffffff, true);
    expect(decodeVectorNetwork(endless)).toBeNull();
  });
});

it('works a boolean out from its layers, each where it stands', () => {
  const layer = (name: string, x: number, more: object = {}) =>
    treeNode('RECTANGLE', name, {
      size: { x: 10, y: 10 },
      transform: { m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: 0 },
      ...more,
    });
  const box = (booleanOperation: string) => {
    const warnings: string[] = [];
    const { nodes } = convertFigmaTree(
      [
        treeNode('BOOLEAN_OPERATION', 'Shape', { booleanOperation }, [
          layer('Bottom', 0),
          layer('Top', 6),
          layer('Hidden', 2, { visible: false }),
          treeNode('FRAME', 'Hidden group', { visible: false }, [
            layer('In it', 40),
          ]),
        ]),
      ],
      [],
      new Map(),
      new Map(),
      (feature) => warnings.push(feature),
    );
    expect([nodes.length, warnings]).toEqual([1, []]);
    const xs = nodes[0]!.components.path!.subPaths.map(({ vertices }) => {
      const all = vertices.map(({ x }) => x);
      return [Math.min(...all), Math.max(...all)];
    });
    return xs.sort(([a], [b]) => a! - b!);
  };
  expect(box('UNION')).toEqual([[0, 16]]);
  expect(box('SUBTRACT')).toEqual([[0, 6]]);
  expect(box('INTERSECT')).toEqual([[6, 10]]);
  expect(box('XOR')).toEqual([
    [0, 6],
    [10, 16],
  ]);
});

it('keeps the hole of a ring that is combined with another shape', () => {
  const { nodes } = convertFigmaTree(
    [
      treeNode('BOOLEAN_OPERATION', 'Badge', { booleanOperation: 'UNION' }, [
        treeNode('ELLIPSE', 'Ring', {
          size: { x: 100, y: 100 },
          arcData: {
            startingAngle: 0,
            endingAngle: Math.PI * 2,
            innerRadius: 0.5,
          },
        }),
        treeNode('RECTANGLE', 'Dot', {
          size: { x: 10, y: 10 },
          transform: { m00: 1, m01: 0, m02: 45, m10: 0, m11: 1, m12: 45 },
        }),
      ]),
    ],
    [],
    new Map(),
  );
  const { subPaths, fillRule } = nodes[0]!.components.path!;
  const widths = subPaths.map(({ vertices }) => {
    const xs = vertices.map(({ x }) => x);
    return Math.round(Math.max(...xs) - Math.min(...xs));
  });
  expect([fillRule, widths.sort((a, b) => a - b)]).toEqual([
    'evenodd',
    [10, 50, 100],
  ]);
});

it('draws a pie and a ring from their angles', () => {
  const arc = (
    startingAngle: number,
    endingAngle: number,
    innerRadius: number,
  ) =>
    convertFigmaTree(
      [
        treeNode('ELLIPSE', 'Progress', {
          size: { x: 100, y: 100 },
          arcData: { startingAngle, endingAngle, innerRadius },
        }),
      ],
      [],
      new Map(),
    ).nodes[0]!.components.path!;
  const pie = arc(0, Math.PI, 0);
  expect(
    pie.subPaths[0]!.vertices.map(({ x, y }) => [Math.round(x), Math.round(y)]),
  ).toEqual([
    [100, 50],
    [50, 100],
    [0, 50],
    [50, 50],
  ]);
  const ring = arc(0, Math.PI * 2, 0.5);
  expect([ring.fillRule, ring.subPaths.length]).toEqual(['evenodd', 2]);
  // More than one turn is a whole one, however much more.
  expect(arc(0, 1e8, 0.5).subPaths).toEqual(ring.subPaths);
  const part = arc(0, Math.PI / 2, 0.5);
  expect(
    part.subPaths[0]!.vertices.map(({ x, y }) => [
      Math.round(x),
      Math.round(y),
    ]),
  ).toEqual([
    [100, 50],
    [50, 100],
    [50, 75],
    [75, 50],
  ]);
});
