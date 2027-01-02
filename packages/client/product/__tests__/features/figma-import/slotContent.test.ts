import { describe, expect, it } from 'vitest';
import {
  buildComponentLibrary,
  convertFigmaTree,
} from '@/features/figma-import/convertNode';
import { createWarningCollector } from '@/features/figma-import/importWarnings';
import type { FigmaTreeNode } from '@/features/figma-import/buildTree';
import type {
  FigmaBlob,
  FigmaGUID,
  FigmaNodeChange,
} from '@/features/figma-import/parseFigFile';
import { treeNode } from './_fixtures';

const g = (localID: number): FigmaGUID => ({ sessionID: 0, localID });
const at = (x: number, y: number) => ({
  m00: 1,
  m01: 0,
  m02: x,
  m10: 0,
  m11: 1,
  m12: y,
});

/** The frame of a component that `defID` makes a slot. */
const slot = (defID: number, children: FigmaTreeNode[] = []) =>
  treeNode(
    'FRAME',
    'Slot',
    {
      guid: g(defID + 1000),
      parameterConsumptionMap: {
        entries: [
          {
            variableField: 'SLOT_CONTENT_ID',
            variableData: { value: { propRefValue: { defId: g(defID) } } },
          },
        ],
      },
    },
    children,
  );

/** The frame on Figma's internal canvas that holds one instance's content. */
const slotContent = (
  id: number,
  children: FigmaTreeNode[] = [],
  overrides: Partial<FigmaNodeChange> = {},
) =>
  treeNode(
    'FRAME',
    'Slot',
    { guid: g(id), isSlotContent: true, ...overrides },
    children,
  );

const fill = (defID: number, contentID: number) => ({
  defID: g(defID),
  varValue: {
    dataType: 'SLOT_CONTENT_ID',
    value: { slotContentIdValue: { guid: g(contentID) } },
  },
});

/** Import `page`, and outline each top-level layer as `name(children)`. */
function convert(
  page: FigmaTreeNode[],
  internal: FigmaTreeNode[],
  blobs: FigmaBlob[] = [],
) {
  const { push, warnings } = createWarningCollector();
  const library = buildComponentLibrary([
    treeNode('CANVAS', 'Page', {}, page),
    treeNode('CANVAS', 'Internal Only Canvas', {}, internal),
  ]);
  const { nodes, rootIds } = convertFigmaTree(
    page,
    blobs,
    new Map(),
    library,
    push,
  );
  const outline = (id: string): string => {
    const children = nodes.filter((node) => node.parentId === id);
    const name = nodes.find((node) => node.id === id)!.name;
    return children.length
      ? `${name}(${children.map((child) => outline(child.id)).join(', ')})`
      : name;
  };
  return { nodes, outlines: rootIds.map(outline), warnings };
}

const card = () =>
  treeNode('SYMBOL', 'Card', { guid: g(1) }, [
    treeNode('RECTANGLE', 'Header', {
      guid: g(2),
      size: { x: 80, y: 20 },
      transform: at(10, 10),
    }),
    slot(100, [treeNode('RECTANGLE', 'Default', { guid: g(3) })]),
  ]);
const use = (name: string, overrides: Partial<FigmaNodeChange> = {}) =>
  treeNode('INSTANCE', name, {
    guid: g(500),
    symbolData: { symbolID: g(1) },
    ...overrides,
  });

describe("an instance's slot content", () => {
  it("replaces the component's own content in that instance only", () => {
    const { outlines, warnings } = convert(
      [
        use('Filled', { componentPropAssignments: [fill(100, 200)] }),
        use('Untouched', { guid: g(501) }),
      ],
      [card(), slotContent(200, [treeNode('RECTANGLE', 'Added')])],
    );
    expect(outlines).toEqual([
      'Filled(Header, Slot(Added))',
      'Untouched(Header, Slot(Default))',
    ]);
    expect(warnings).toEqual([]);
  });

  it('stays empty when the instance cleared the slot', () => {
    const { outlines } = convert(
      [use('Cleared', { componentPropAssignments: [fill(100, 200)] })],
      [card(), slotContent(200)],
    );
    expect(outlines).toEqual(['Cleared(Header, Slot)']);
  });

  it('does not stretch the layers when it makes the instance taller', () => {
    const { nodes } = convert(
      [
        use('Taller', {
          size: { x: 100, y: 200 },
          componentPropAssignments: [fill(100, 200)],
        }),
      ],
      [
        card(),
        slotContent(
          200,
          [treeNode('RECTANGLE', 'Added', { size: { x: 60, y: 70 } })],
          { size: { x: 80, y: 150 }, transform: at(10, 40) },
        ),
      ],
    );
    const box = (name: string) =>
      nodes.find((node) => node.name === name)!.components.transform;
    expect(box('Header')).toMatchObject({ y: 10, height: 20 });
    expect(box('Slot')).toMatchObject({ y: 40, height: 150 });
    expect(box('Added')).toMatchObject({ width: 60, height: 70 });
  });

  it('is imported for an instance inside it, also of the same component', () => {
    const { outlines, warnings } = convert(
      [use('Outer', { componentPropAssignments: [fill(100, 200)] })],
      [
        card(),
        slotContent(200, [
          use('Inner', {
            guid: g(501),
            componentPropAssignments: [fill(100, 201)],
          }),
        ]),
        slotContent(201, [treeNode('RECTANGLE', 'Added')]),
      ],
    );
    expect(outlines).toEqual([
      'Outer(Header, Slot(Inner(Header, Slot(Added))))',
    ]);
    expect(warnings).toEqual([]);
  });

  it("falls back to the component's own content when it contains itself", () => {
    const { outlines, warnings } = convert(
      [use('Outer', { componentPropAssignments: [fill(100, 200)] })],
      [
        card(),
        slotContent(200, [
          use('Loop', {
            guid: g(501),
            componentPropAssignments: [fill(100, 200)],
          }),
        ]),
      ],
    );
    expect(outlines).toEqual([
      'Outer(Header, Slot(Loop(Header, Slot(Default))))',
    ]);
    expect(warnings).toHaveLength(1);
  });

  it("falls back to the component's own content when the file lacks it", () => {
    const { outlines, warnings } = convert(
      [use('Filled', { componentPropAssignments: [fill(100, 200)] })],
      [card()],
    );
    expect(outlines).toEqual(['Filled(Header, Slot(Default))']);
    expect(warnings).toEqual([
      expect.objectContaining({ reason: expect.stringContaining('"Filled"') }),
    ]);
  });

  it("keeps its colors when an override recolors the component's same shape", () => {
    // MOVE 0,0  LINE 10,0  LINE 0,10  CLOSE
    const triangle = new DataView(new ArrayBuffer(28));
    [
      [1, 0, 0],
      [2, 10, 0],
      [2, 0, 10],
    ].forEach(([command, x, y], i) => {
      triangle.setUint8(i * 9, command!);
      triangle.setFloat32(i * 9 + 1, x!, true);
      triangle.setFloat32(i * 9 + 5, y!, true);
    });
    const solid = (r: number) => [
      { type: 'SOLID', color: { r, g: 0, b: 0, a: 1 }, opacity: 1 },
    ];
    const icon = (name: string, id: number) =>
      treeNode('VECTOR', name, {
        guid: g(id),
        fillPaints: solid(0),
        fillGeometry: [{ commandsBlob: 0 }],
      });
    const { nodes } = convert(
      [
        use('Filled', {
          componentPropAssignments: [fill(100, 200)],
          symbolData: {
            symbolID: g(1),
            symbolOverrides: [
              { guidPath: { guids: [g(2)] }, fillPaints: solid(1) },
            ],
          },
          derivedSymbolData: [
            {
              guidPath: { guids: [g(2)] },
              fillGeometry: [{ commandsBlob: 0 }],
            },
          ],
        }),
      ],
      [
        treeNode('SYMBOL', 'Card', { guid: g(1) }, [
          icon('Card icon', 2),
          slot(100),
        ]),
        slotContent(200, [icon('Added icon', 3)]),
      ],
      [{ bytes: new Uint8Array(triangle.buffer) }],
    );
    const color = (name: string) =>
      nodes.find((node) => node.name === name)!.components.fills!.fills[0]!
        .paint;
    expect(color('Card icon')).not.toEqual(color('Added icon'));
    expect(color('Added icon')).toMatchObject({ color: { r: 0 } });
  });
});
