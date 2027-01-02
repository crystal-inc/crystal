import { expect, it } from 'vitest';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';
import {
  buildComponentLibrary,
  convertFigmaTree,
} from '@/features/figma-import/convertNode';
import type { FigmaNodeChange } from '@/features/figma-import/parseFigFile';
import { treeNode } from './_fixtures';

const id = (localID: number) => ({ sessionID: 1, localID });
const at = (x: number, y: number) => ({
  m00: 1,
  m01: 0,
  m02: x,
  m10: 0,
  m11: 1,
  m12: y,
});
/** A quarter turn, standing at `x`, `y`. */
const turned = (x: number, y: number) => ({
  m00: 0,
  m01: -1,
  m02: x,
  m10: 1,
  m11: 0,
  m12: y,
});
const layer = (
  type: string,
  name: string,
  [x, y, width, height]: readonly [number, number, number, number],
  fields: Partial<FigmaNodeChange> = {},
  children: FigmaTreeNode[] = [],
) =>
  treeNode(
    type,
    name,
    { transform: at(x, y), size: { x: width, y: height }, ...fields },
    children,
  );

const GROWS = { horizontalConstraint: 'SCALE', verticalConstraint: 'SCALE' };
const RIGHT = { horizontalConstraint: 'MAX' };
const ROW = { stackMode: 'HORIZONTAL', stackPrimarySizing: 'FIXED' };

/** A component with `children`, and where `layer` is in an instance of another size. */
function laidOut(
  component: Partial<FigmaNodeChange>,
  children: FigmaTreeNode[],
  instance: Partial<FigmaNodeChange>,
) {
  const { nodes } = convertFigmaTree(
    [
      treeNode('INSTANCE', 'Use', {
        ...instance,
        symbolData: { symbolID: id(1), ...instance.symbolData },
      }),
    ],
    [],
    new Map(),
    buildComponentLibrary([
      treeNode('CANVAS', 'Library', {}, [
        treeNode(
          'SYMBOL',
          'Component',
          { guid: id(1), overrideKey: id(900), ...component },
          children,
        ),
      ]),
    ]),
  );
  return (name: string) => {
    const { x, y, width, height } = nodes.find((node) => node.name === name)!
      .components.transform;
    return [x, y, width, height];
  };
}

it.each<
  [
    string,
    Parameters<typeof laidOut>,
    Record<string, [number, number, number, number]>,
  ]
>([
  [
    // Figma records the instance's own resize as a change of the component itself.
    'an instance that states only its own size',
    [
      { size: { x: 24, y: 24 } },
      [layer('RECTANGLE', 'Dot', [4, 4, 16, 16], GROWS)],
      {
        size: { x: 48, y: 48 },
        symbolData: {
          symbolOverrides: [
            { guidPath: { guids: [id(900)] }, size: { x: 48, y: 48 } },
          ],
        },
      },
    ],
    { Dot: [8, 8, 32, 32] },
  ],
  [
    'a group, a frame that fits its layers, which has no say itself',
    [
      { size: { x: 20, y: 20 } },
      [
        layer('FRAME', 'Group', [2, 2, 16, 16], { resizeToFit: true }, [
          layer('RECTANGLE', 'Dot', [0, 0, 16, 16], GROWS),
        ]),
      ],
      { size: { x: 10, y: 10 } },
    ],
    { Group: [1, 1, 8, 8], Dot: [0, 0, 8, 8] },
  ],
  [
    'a layer taken out of auto layout',
    [
      { size: { x: 100, y: 40 }, ...ROW },
      [
        layer('RECTANGLE', 'Pinned', [80, 10, 16, 16], {
          ...RIGHT,
          stackPositioning: 'ABSOLUTE',
        }),
      ],
      { size: { x: 200, y: 40 } },
    ],
    { Pinned: [180, 10, 16, 16] },
  ],
  [
    'what is in a layer that grew',
    [
      { size: { x: 100, y: 100 } },
      [
        layer(
          'FRAME',
          'Panel',
          [10, 10, 80, 80],
          { horizontalConstraint: 'STRETCH' },
          [layer('RECTANGLE', 'Pinned', [60, 0, 10, 10], RIGHT)],
        ),
      ],
      { size: { x: 200, y: 100 } },
    ],
    { Panel: [10, 10, 180, 80], Pinned: [160, 0, 10, 10] },
  ],
])('lays out %s', (_, source, expected) => {
  const boxOf = laidOut(...source);
  expect(
    Object.fromEntries(
      Object.keys(expected).map((name) => [name, boxOf(name)]),
    ),
  ).toEqual(expected);
});

it('keeps a turned divider on its line, as long as the side it follows', () => {
  const { nodes } = convertFigmaTree(
    [
      treeNode('INSTANCE', 'Use', {
        size: { x: 100, y: 200 },
        symbolData: { symbolID: id(1) },
      }),
    ],
    [],
    new Map(),
    buildComponentLibrary([
      treeNode('CANVAS', 'Library', {}, [
        treeNode(
          'SYMBOL',
          'Component',
          { guid: id(1), size: { x: 100, y: 100 } },
          [
            treeNode('LINE', 'Divider', {
              size: { x: 100, y: 0 },
              transform: turned(50, 0),
              horizontalConstraint: 'CENTER',
              verticalConstraint: 'STRETCH',
            }),
          ],
        ),
      ]),
    ]),
  );
  const { x, y, width, height, rotation } = nodes.find(
    ({ name }) => name === 'Divider',
  )!.components.transform;
  expect({ rotation: Math.abs(rotation), width }).toEqual({
    rotation: 90,
    width: 200,
  });
  // The engine turns a box around its middle.
  expect([x + width / 2, y + height / 2]).toEqual([50, 100]);
});
