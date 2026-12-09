import { perSideValue, uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import { canAcceptChild, type TextComponent } from '@repo/engine/nodes';
import { flattenTextNode } from '@repo/renderer/render-core/readback/flattenTextDoc';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { createWarningCollector } from '@/features/figma-import/importWarnings';
import { treeNode } from './_fixtures';

/** Extract the plain text characters from a TextComponent's PM doc. */
function extractText(doc: TextComponent['doc']): string {
  const json = yXmlFragmentToProsemirrorJSON(doc) as {
    content?: Array<{ content?: Array<{ text?: string }> }>;
  };
  return (json.content ?? [])
    .flatMap((p) => p.content ?? [])
    .map((run) => run.text ?? '')
    .join('');
}

function requiredNode(
  nodes: ReturnType<typeof convertFigmaTree>['nodes'],
  name: string,
) {
  const node = nodes.find((candidate) => candidate.name === name);
  if (!node) throw new Error(`The imported scene has no node named "${name}"`);
  return node;
}

describe('convertFigmaTree — orphaned children on non-frame shapes', () => {
  it('preserves mixed Figma run colors at the renderer boundary', () => {
    const tree = treeNode('TEXT', 'Mixed colors', {
      fillPaints: [
        {
          type: 'SOLID',
          color: { r: 1, g: 0, b: 0, a: 1 },
          visible: true,
        },
      ],
      textData: {
        characters: 'redblue',
        characterStyleIDs: [0, 0, 0, 1, 1, 1, 1],
        styleOverrideTable: [
          {
            styleID: 1,
            fillPaints: [
              {
                type: 'SOLID',
                color: { r: 0, g: 0, b: 1, a: 1 },
                visible: true,
              },
            ],
          },
        ],
      },
    });

    const { nodes } = convertFigmaTree([tree], [], new Map());
    const text = nodes.find((node) => node.type === 'text')!;
    const flat = flattenTextNode(text, () => 0)!;

    expect(flat.paragraphs[0]?.spans).toMatchObject([
      {
        text: 'red',
        fills: [
          {
            paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
      },
      {
        text: 'blue',
        fills: [
          {
            paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
      },
    ]);
  });

  it('preserves editable text beneath frames and shape-backed containers', () => {
    const frame = treeNode('FRAME', 'Frame', { locked: true }, [
      treeNode('TEXT', 'Hello', {
        textData: { characters: 'Hello' },
        fontSize: 16,
      }),
      treeNode('RECTANGLE', 'Locked child', { locked: true }),
    ]);
    const rect = treeNode('RECTANGLE', 'Button', {}, [
      treeNode('TEXT', 'Click me', {
        textData: { characters: 'Click me' },
        fontSize: 14,
      }),
    ]);
    const ellipse = treeNode('ELLIPSE', 'Badge', {}, [
      treeNode('TEXT', 'label', { textData: { characters: 'label' } }),
    ]);
    // Image promotion must preserve the overlay; a plain image has no children.
    const imageRect = treeNode(
      'RECTANGLE',
      'BgWithLabel',
      {
        fillPaints: [
          { type: 'IMAGE', image: { hash: new Uint8Array([1, 2, 3]) } },
        ],
      },
      [treeNode('TEXT', 'overlay', { textData: { characters: 'overlay' } })],
    );

    const { nodes, rootIds } = convertFigmaTree(
      [frame, rect, ellipse, imageRect],
      [],
      new Map(),
    );
    expect(rootIds).toHaveLength(4);
    expect(nodes).toHaveLength(9);
    for (const [parentName, label] of [
      ['Frame', 'Hello'],
      ['Button', 'Click me'],
      ['Badge', 'label'],
      ['BgWithLabel', 'overlay'],
    ] as const) {
      const parent = requiredNode(nodes, parentName);
      const child = requiredNode(nodes, label);
      expect(rootIds).toContain(parent.id);
      expect(child.parentId).toBe(parent.id);
      expect(child.type).toBe('text');
      expect(extractText(child.components.text!.doc)).toBe(label);
    }
    expect(requiredNode(nodes, 'Frame').components.appearance.locked).toBe(
      false,
    );
    expect(
      requiredNode(nodes, 'Locked child').components.appearance.locked,
    ).toBe(false);
  });

  it('materializes section backgrounds/shadows and text strokes on the correct nodes', () => {
    const backgroundOnly = treeNode('SECTION', 'My Section', {
      size: { x: 200, y: 200 },
      backgroundPaints: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }],
    });
    const shadowOnly = treeNode('SECTION', 'Shadowed', {
      size: { x: 200, y: 200 },
      effects: [
        {
          type: 'DROP_SHADOW',
          radius: 4,
          color: { r: 0, g: 0, b: 0, a: 0.5 },
          offset: { x: 0, y: 2 },
          visible: true,
        },
      ],
    });
    const outlined = treeNode('TEXT', 'Outlined', {
      textData: { characters: 'Hi' },
      fontSize: 16,
      strokePaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }],
      strokeWeight: 2,
      strokeAlign: 'OUTSIDE',
    });
    const plain = treeNode('TEXT', 'Plain', {
      textData: { characters: 'Hi' },
      fontSize: 16,
    });
    const plainSibling = treeNode('TEXT', 'Plain after outlined', {
      textData: { characters: 'Hi' },
      fontSize: 16,
    });

    const { nodes } = convertFigmaTree(
      [plain, backgroundOnly, shadowOnly, outlined, plainSibling],
      [],
      new Map(),
    );
    const sectionWithBackground = requiredNode(nodes, 'My Section');
    expect(sectionWithBackground.type).toBe('section');
    expect(sectionWithBackground.components.fills?.fills).toHaveLength(1);
    const sectionWithShadow = requiredNode(nodes, 'Shadowed');
    expect(sectionWithShadow.type).toBe('section');
    expect(sectionWithShadow.components.effects?.effects).toHaveLength(1);
    expect(sectionWithShadow.components.effects?.effects[0]?.type).toBe(
      'dropShadow',
    );

    const outlinedText = requiredNode(nodes, 'Outlined');
    expect(outlinedText.type).toBe('text');
    const strokes = outlinedText.components.strokes?.strokes;
    expect(strokes).toHaveLength(1);
    expect(strokes?.[0]?.weight).toEqual(uniformValue(2));
    for (const name of ['Plain', 'Plain after outlined']) {
      const plainText = requiredNode(nodes, name);
      expect(plainText.type).toBe('text');
      expect(plainText.components.strokes).toBeUndefined();
    }
  });

  it('[AL-IMPORT-025] preserves raw .fig per-side stroke weights', () => {
    const tree = treeNode('FRAME', 'Individual border', {
      strokePaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }],
      strokeWeight: 1,
      borderStrokeWeightsIndependent: true,
      borderTopWeight: 2,
      borderRightWeight: 4,
      borderBottomWeight: 6,
      borderLeftWeight: 8,
      strokeAlign: 'INSIDE',
    });

    const result = convertFigmaTree([tree], [], new Map());
    const frame = result.nodes.find((node) => node.type === 'frame')!;
    expect(frame.components.strokes?.strokes[0]?.weight).toEqual(
      perSideValue({ top: 2, right: 4, bottom: 6, left: 8 }),
    );
  });

  it('[AL-IMPORT-027] keeps a Figma Grid frame and child snapshot when only Flex is supported', () => {
    const { push, warnings } = createWarningCollector();
    const grid = treeNode(
      'FRAME',
      'Grid',
      { stackMode: undefined, layoutMode: 'GRID' },
      [
        treeNode('RECTANGLE', 'Cell', {
          size: { x: 30, y: 20 },
          transform: { m00: 1, m01: 0, m02: 17, m10: 0, m11: 1, m12: 23 },
        }),
      ],
    );

    const { nodes } = convertFigmaTree([grid], [], new Map(), new Map(), push);
    const frame = nodes.find((node) => node.name === 'Grid')!;
    const child = nodes.find((node) => node.name === 'Cell')!;

    expect(frame.components.children?.flexLayout).toBeNull();
    expect(child.parentId).toBe(frame.id);
    expect(child.components.transform).toMatchObject({
      x: 17,
      y: 23,
      width: 30,
      height: 20,
    });
    expect(warnings).toEqual([
      expect.objectContaining({ feature: 'Figma Grid Auto Layout' }),
    ]);
  });

  it('promotes sections out of frames yet keeps section ancestry and local coordinates', () => {
    const nested = treeNode('SECTION', 'Promoted', {
      size: { x: 100, y: 100 },
      transform: { m00: 1, m01: 0, m02: 50, m10: 0, m11: 1, m12: 50 },
    });
    const frame = treeNode(
      'FRAME',
      'Frame',
      {
        size: { x: 500, y: 500 },
        transform: { m00: 1, m01: 0, m02: 200, m10: 0, m11: 1, m12: 200 },
      },
      [nested],
    );
    const inner = treeNode('SECTION', 'Inner', {
      size: { x: 50, y: 50 },
      transform: { m00: 1, m01: 0, m02: 20, m10: 0, m11: 1, m12: 20 },
    });
    const outer = treeNode(
      'SECTION',
      'Outer',
      {
        size: { x: 200, y: 200 },
        transform: { m00: 1, m01: 0, m02: 100, m10: 0, m11: 1, m12: 100 },
      },
      [inner],
    );

    const { nodes, rootIds } = convertFigmaTree([frame, outer], [], new Map());
    const promoted = requiredNode(nodes, 'Promoted');
    expect(promoted.type).toBe('section');
    expect(promoted.parentId).toBeNull();
    expect(rootIds).toContain(promoted.id);
    expect(promoted.components.transform).toMatchObject({ x: 250, y: 250 });

    const innerNode = requiredNode(nodes, 'Inner');
    const outerNode = requiredNode(nodes, 'Outer');
    expect(innerNode.parentId).toBe(outerNode.id);
    expect(rootIds).not.toContain(innerNode.id);
    expect(innerNode.components.transform.x).toBe(20);
  });

  it('imports a SLICE node as a slice (not skipped)', () => {
    const slice = treeNode('SLICE', 'Export Slice');
    const { nodes, rootIds } = convertFigmaTree([slice], [], new Map());
    expect(rootIds).toHaveLength(1);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].type).toBe('slice');
  });
});

describe('convertFigmaTree — image-filled ellipse rounding', () => {
  it('clips image-filled ellipses by their shorter side and preserves an authored image radius', () => {
    const fillPaints = [
      { type: 'IMAGE', image: { hash: new Uint8Array([1, 2, 3]) } },
    ];
    const avatar = treeNode('ELLIPSE', 'Ellipse 15', {
      size: { x: 46, y: 46 },
      fillPaints,
    });
    const oval = treeNode('ELLIPSE', 'Oval', {
      size: { x: 60, y: 40 },
      fillPaints,
    });
    const rectangle = treeNode('ROUNDED_RECTANGLE', 'Figma - png', {
      size: { x: 70, y: 70 },
      cornerRadius: 13,
      fillPaints,
    });
    const { nodes } = convertFigmaTree(
      [avatar, oval, rectangle],
      [],
      new Map(),
    );
    for (const [name, radius] of [
      ['Ellipse 15', 23],
      ['Oval', 20],
      ['Figma - png', 13],
    ] as const) {
      const image = requiredNode(nodes, name);
      expect(image.type).toBe('image');
      expect(image.components.cornerRadius?.cornerRadius).toEqual(
        uniformValue(radius),
      );
    }
  });
});

describe('convertFigmaTree — GROUP → group', () => {
  it('maps a Figma GROUP to a box-less engine "group" with valid child links', () => {
    const group = treeNode('GROUP', 'Icon group', { size: { x: 40, y: 40 } }, [
      treeNode('RECTANGLE', 'bg', { size: { x: 40, y: 40 } }),
      treeNode('TEXT', 'label', {
        textData: { characters: 'Hi' },
        fontSize: 12,
      }),
    ]);
    const { nodes, rootIds } = convertFigmaTree([group], [], new Map());

    const groupNode = nodes.find((n) => n.type === 'group')!;
    expect(groupNode).toBeDefined();
    expect(groupNode.name).toBe('Icon group');
    expect(rootIds).toContain(groupNode.id);

    // Box-less container: children bag present + non-clipping, no auto-layout,
    // and DELIBERATELY no fills / strokes / cornerRadius of its own.
    expect(groupNode.components.children?.clipContent).toBe(false);
    expect(groupNode.components.children?.flexLayout).toBeUndefined();
    expect(groupNode.components.fills).toBeUndefined();
    expect(groupNode.components.strokes).toBeUndefined();
    expect(groupNode.components.cornerRadius).toBeUndefined();

    // Children link back to the group AND each (parent, child) pair is a legal
    // placement under the engine's parenting rules.
    const kids = nodes.filter((n) => n.parentId === groupNode.id);
    expect(kids).toHaveLength(2);
    for (const kid of kids) {
      expect(canAcceptChild(groupNode, kid)).toBe(true);
    }
  });

  it('carries a GROUP effect (shadow) onto the group node', () => {
    const group = treeNode(
      'GROUP',
      'Shadowed',
      {
        size: { x: 20, y: 20 },
        effects: [
          {
            type: 'DROP_SHADOW',
            radius: 3,
            color: { r: 0, g: 0, b: 0, a: 0.4 },
            offset: { x: 0, y: 1 },
            visible: true,
          },
        ],
      },
      [treeNode('RECTANGLE', 'r')],
    );
    const { nodes } = convertFigmaTree([group], [], new Map());
    const groupNode = nodes.find((n) => n.type === 'group')!;
    expect(groupNode.components.effects?.effects).toHaveLength(1);
    expect(groupNode.components.effects!.effects[0].type).toBe('dropShadow');
  });

  it('never-silent: a GROUP carrying a fill/stroke drops it with a warning', () => {
    const { push, warnings } = createWarningCollector();
    const group = treeNode(
      'GROUP',
      'Painted',
      {
        size: { x: 30, y: 30 },
        fillPaints: [
          { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } } as never,
        ],
        strokePaints: [
          { type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } } as never,
        ],
        strokeWeight: 2,
      },
      [treeNode('RECTANGLE', 'r')],
    );
    const { nodes } = convertFigmaTree([group], [], new Map(), new Map(), push);

    const groupNode = nodes.find((n) => n.type === 'group')!;
    // The stray box paint is dropped, not attached...
    expect(groupNode.components.fills).toBeUndefined();
    expect(groupNode.components.strokes).toBeUndefined();
    // ...and never silently — each drop is reported.
    expect(warnings.some((w) => w.feature === 'Group fill')).toBe(true);
    expect(warnings.some((w) => w.feature === 'Group stroke')).toBe(true);
  });
});
