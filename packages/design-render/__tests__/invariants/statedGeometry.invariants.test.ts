import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { parse, type CrystalDocument } from '@repo/crystal-format';
import type { TextLayoutMetricsProvider } from '@repo/renderer/geometry-projection';
import { createRendererGeometryEnvironment } from '../../src/geometryEnvironment';
import { measureSceneGeometry } from '../../src/measureSceneGeometry';
import { buildRasterScene, subtreeIds } from '../../src/rasterScene';
import { statedGeometry } from '../../src/statedGeometry';

const noText: TextLayoutMetricsProvider = {
  internFont: () => 0,
  measureText: () => ({ width: 10, height: 10 }) as never,
};

function documentOf(body: string): CrystalDocument {
  const parsed = parse(
    `<Crystal version="1">\n  <Page id="p1" name="Home">\n${body}\n  </Page>\n</Crystal>`,
    { mode: 'strict' },
  );
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.diagnostics));
  return parsed.doc;
}

/** What the editor would answer: the real projection over the materialized scene. */
async function projected(doc: CrystalDocument, rootId: string) {
  const built = await buildRasterScene(doc, {
    pageId: 'p1',
    rootIds: [rootId],
    maxNodes: 200,
  });
  if (!built.ok) throw new Error(built.detail);
  try {
    return measureSceneGeometry({
      graph: built.scene.graph,
      nodeIds: subtreeIds(built.scene.graph, rootId),
      environment: createRendererGeometryEnvironment([]),
      textLayoutMetrics: noText,
      maxPasses: 8,
      maxTextBytesPerPass: 1024 * 1024,
    }).boxes;
  } finally {
    await built.scene.dispose();
  }
}

const wire = (box: {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  skew?: number;
  flipHorizontal?: boolean;
}) => ({
  x: box.x,
  y: box.y,
  width: box.width,
  height: box.height,
  rotation: box.rotation ?? 0,
  skew: box.skew ?? 0,
  flipHorizontal: box.flipHorizontal ?? false,
});

const EXTRAS = [
  'opacity={0.5}',
  'radius={8}',
  'fill="#ff0000"',
  'stroke="#000000" strokeWidth={3} strokeAlign="outside"',
  'effects={[{"type":"dropShadow","color":{"r":0,"g":0,"b":0,"a":0.5},"offset":{"x":0,"y":20},"radius":4,"spread":0,"visible":true,"referenceId":"e1"}]}',
  'blend="multiply"',
  'visible={false}',
  'clip={true}',
];

type Shape = Readonly<{
  tag: 'Frame' | 'Rect' | 'Ellipse';
  box: readonly [x: number, y: number, w: number, h: number];
  rotation: number | null;
  extras: readonly string[];
  children: readonly Shape[];
}>;

/** Whole numbers and eighths alike. */
const between = (min: number, max: number) =>
  fc.oneof(
    fc.integer({ min, max }),
    fc.integer({ min: min * 8, max: max * 8 }).map((value) => value / 8),
  );

const shapeOf = (
  tag: fc.Arbitrary<Shape['tag']>,
  children: fc.Arbitrary<readonly Shape[]>,
): fc.Arbitrary<Shape> =>
  fc.record({
    tag,
    box: fc.tuple(
      between(-400, 400),
      between(-400, 400),
      between(1, 600),
      between(1, 600),
    ),
    rotation: fc.option(between(-400, 400)),
    extras: fc.subarray(EXTRAS),
    children,
  });

/** A tree of shapes and plain frames. */
const tree = fc.letrec<{ frame: Shape; shape: Shape }>((tie) => ({
  frame: shapeOf(
    fc.constant('Frame'),
    fc.array(tie('shape'), { maxLength: 4, depthIdentifier: 'tree' }),
  ),
  shape: fc.oneof(
    { depthIdentifier: 'tree', maxDepth: 4 },
    shapeOf(fc.constantFrom('Rect', 'Ellipse'), fc.constant([])),
    tie('frame'),
  ),
}));

/** The tree as text; its elements are `n0`, `n1`, … from the root down. */
function printed(root: Shape): { text: string; count: number } {
  let count = 0;
  const visit = ({ tag, box, rotation, extras, children }: Shape): string => {
    const id = `n${count++}`;
    const [x, y, w, h] = box;
    const attrs = [
      `x={${x}} y={${y}} w={${w}} h={${h}}`,
      ...(rotation === null ? [] : [`rotation={${rotation}}`]),
      ...extras.filter(
        (extra) =>
          (tag === 'Frame' || !extra.startsWith('clip')) &&
          (tag !== 'Ellipse' || !extra.startsWith('radius')),
      ),
    ];
    return `<${tag} id="${id}" ${attrs.join(' ')}>${children.map(visit).join('')}</${tag}>`;
  };
  return { text: visit(root), count };
}

describe('statedGeometry', () => {
  it.prop([tree.frame, fc.nat()], { numRuns: 60 })(
    'answers the very boxes the projection resolves, of the root and of anything in it',
    async (root, pick) => {
      const { text, count } = printed(root);
      const doc = documentOf(text);
      const asked = `n${pick % count}`;
      const stated = statedGeometry(doc, asked);
      expect(stated).not.toBeNull();
      const real = await projected(doc, asked);
      expect(
        Object.fromEntries([...stated!].map(([id, box]) => [id, wire(box)])),
      ).toEqual(
        Object.fromEntries([...real].map(([id, box]) => [id, wire(box)])),
      );
    },
  );

  const inside = (child: string, frame = '') =>
    documentOf(
      `<Frame id="n0" x={0} y={0} w={200} h={100} ${frame}>${child}</Frame>`,
    );
  const rect = `<Rect id="a" x={5} y={6} w={30} h={30} />`;

  it.each([
    ['a layout', inside(rect, `layout="row"`)],
    [
      'a layout further down',
      inside(
        `<Frame id="m" x={0} y={0} w={9} h={9} layout="column">${rect}</Frame>`,
      ),
    ],
    ['a text', inside(`<Text id="t" x={0} y={0} w={50} h={20}>Hi</Text>`)],
    [
      'a group',
      inside(`<Group id="g" x={0} y={0} w={9} h={9}>${rect}</Group>`),
    ],
    [
      'a constraint',
      inside(`<Rect id="a" x={5} y={6} w={30} h={30} hConstraint="stretch" />`),
    ],
  ])('leaves %s to the editor', (_what, doc) => {
    expect(statedGeometry(doc, 'n0')).toBeNull();
  });

  it('leaves what a layout above it places to the editor', () => {
    const doc = inside(
      `<Frame id="m" x={7} y={7} w={50} h={50}>${rect}</Frame>`,
      `layout="row"`,
    );
    expect(statedGeometry(doc, 'm')).toBeNull();
    expect(statedGeometry(doc, 'a')).toBeNull();
  });

  it('leaves a root the document does not hold to the editor', () => {
    expect(statedGeometry(inside(rect), 'gone')).toBeNull();
  });
});
