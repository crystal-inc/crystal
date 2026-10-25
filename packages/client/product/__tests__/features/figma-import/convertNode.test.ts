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
      { text: 'red', fills: [{ paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } }, opacity: 1, visible: true }] },
      { text: 'blue', fills: [{ paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } }, opacity: 1, visible: true }] },
    ]);
  });

  it('preserves TEXT children of a FRAME (sanity check)', () => {
    const frameWithText = treeNode('FRAME', 'Frame', {}, [
      treeNode('TEXT', 'Hello', {
        textData: { characters: 'Hello' },
        fontSize: 16,
      }),
    ]);

    const { nodes, rootIds } = convertFigmaTree([frameWithText], [], new Map());
    expect(rootIds).toHaveLength(1);
    expect(nodes).toHaveLength(2);
    const textNode = nodes.find((n) => n.type === 'text');
    expect(textNode?.components.text?.doc).toBeDefined();
    expect(extractText(textNode!.components.text!.doc)).toBe('Hello');
  });

  it('preserves TEXT children of a RECTANGLE (currently broken)', () => {
    // A design tool can nest text inside a rectangle in some configurations —
    // e.g. "shape with text" primitives. The engine needs the text to
    // survive the import.
    const rectWithText = treeNode('RECTANGLE', 'Button', {}, [
      treeNode('TEXT', 'Click me', {
        textData: { characters: 'Click me' },
        fontSize: 14,
      }),
    ]);

    const { nodes } = convertFigmaTree([rectWithText], [], new Map());
    const textNode = nodes.find((n) => n.type === 'text');
    expect(textNode, 'text child of rect must be imported').toBeDefined();
    expect(extractText(textNode!.components.text!.doc)).toBe('Click me');
  });

  it('preserves children of an ELLIPSE', () => {
    const ellipseWithText = treeNode('ELLIPSE', 'Badge', {}, [
      treeNode('TEXT', 'label', { textData: { characters: 'label' } }),
    ]);
    const { nodes } = convertFigmaTree([ellipseWithText], [], new Map());
    expect(nodes.find((n) => n.type === 'text')).toBeDefined();
  });

  it('maps a Figma SECTION node to internal type "section"', () => {
    const tree = treeNode('SECTION', 'My Section', {
      size: { x: 200, y: 200 },
    });
    const result = convertFigmaTree([tree], [], new Map());
    const section = result.nodes.find((n) => n.type === 'section');
    expect(section).toBeDefined();
    expect(section!.name).toBe('My Section');
  });

  it('imports locked Figma nodes as UNLOCKED so they stay selectable/editable', () => {
    const tree = treeNode('FRAME', 'Locked bg', { locked: true }, [
      treeNode('RECTANGLE', 'child', { locked: true }),
    ]);
    const { nodes } = convertFigmaTree([tree], [], new Map());
    expect(nodes.length).toBeGreaterThan(0);
    for (const n of nodes) {
      expect(
        n.components.appearance.locked,
        `${n.name} must import unlocked`,
      ).toBe(false);
    }
  });

  it('attaches effects to a SECTION even though section has no default effects component', () => {
    const tree = treeNode('SECTION', 'Shadowed', {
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
    const result = convertFigmaTree([tree], [], new Map());
    const section = result.nodes.find((n) => n.type === 'section')!;
    expect(section.components.effects?.effects).toHaveLength(1);
    expect(section.components.effects!.effects[0].type).toBe('dropShadow');
  });

  it('attaches strokes to a TEXT node even though text has no default strokes component', () => {
    const tree = treeNode('TEXT', 'Outlined', {
      textData: { characters: 'Hi' },
      fontSize: 16,
      strokePaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 } }],
      strokeWeight: 2,
      strokeAlign: 'OUTSIDE',
    });
    const result = convertFigmaTree([tree], [], new Map());
    const text = result.nodes.find((n) => n.type === 'text')!;
    expect(text.components.strokes?.strokes).toHaveLength(1);
    expect(text.components.strokes!.strokes[0].weight).toEqual(uniformValue(2));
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

  it('does not attach an empty strokes component to a text node without strokes', () => {
    const tree = treeNode('TEXT', 'Plain', {
      textData: { characters: 'Hi' },
      fontSize: 16,
    });
    const result = convertFigmaTree([tree], [], new Map());
    const text = result.nodes.find((n) => n.type === 'text')!;
    expect(text.components.strokes).toBeUndefined();
  });

  it('promotes a section nested in a Figma frame to root with absolute coords', () => {
    const child = treeNode('SECTION', 'Nested', {
      size: { x: 100, y: 100 },
      transform: { m00: 1, m01: 0, m02: 50, m10: 0, m11: 1, m12: 50 },
    });
    const parent = treeNode(
      'FRAME',
      'Frame',
      {
        size: { x: 500, y: 500 },
        transform: { m00: 1, m01: 0, m02: 200, m10: 0, m11: 1, m12: 200 },
      },
      [child],
    );

    const result = convertFigmaTree([parent], [], new Map());
    const section = result.nodes.find((n) => n.type === 'section')!;
    expect(section.parentId).toBeNull();
    expect(section.components.transform.x).toBe(250);
    expect(section.components.transform.y).toBe(250);
  });

  it('keeps a section nested inside another section', () => {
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

    const result = convertFigmaTree([outer], [], new Map());
    const innerNode = result.nodes.find((n) => n.name === 'Inner')!;
    const outerNode = result.nodes.find((n) => n.name === 'Outer')!;
    expect(innerNode.parentId).toBe(outerNode.id);
    expect(innerNode.components.transform.x).toBe(20);
  });

  it('promoted sections appear in rootIds', () => {
    const child = treeNode('SECTION', 'Nested', { size: { x: 100, y: 100 } });
    const parent = treeNode('FRAME', 'Frame', { size: { x: 500, y: 500 } }, [
      child,
    ]);

    const result = convertFigmaTree([parent], [], new Map());
    const section = result.nodes.find((n) => n.type === 'section')!;
    expect(result.rootIds).toContain(section.id);
  });

  it("imports a section's backgroundPaints as fills", () => {
    const tree = treeNode('SECTION', 'S', {
      size: { x: 100, y: 100 },
      backgroundPaints: [
        { type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } },
      ] as never,
    });
    const result = convertFigmaTree([tree], [], new Map());
    const section = result.nodes.find((n) => n.type === 'section')!;
    expect(section.components.fills?.fills).toHaveLength(1);
  });

  it('imports a SLICE node as a slice (not skipped)', () => {
    const slice = treeNode('SLICE', 'Export Slice');
    const { nodes, rootIds } = convertFigmaTree([slice], [], new Map());
    expect(rootIds).toHaveLength(1);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].type).toBe('slice');
  });

  it('preserves text children of an image-filled RECTANGLE (regression)', () => {
    // Image fill normally promotes the node to 'image', which has no
    // `children` component — children would be silently dropped. The
    // children-bearing branch must take precedence.
    const imageRectWithText = treeNode(
      'RECTANGLE',
      'BgWithLabel',
      {
        fillPaints: [
          {
            type: 'IMAGE',
            image: { hash: new Uint8Array([1, 2, 3]) },
          } as never,
        ],
      },
      [treeNode('TEXT', 'overlay', { textData: { characters: 'overlay' } })],
    );

    const { nodes } = convertFigmaTree([imageRectWithText], [], new Map());
    const text = nodes.find((n) => n.type === 'text');
    expect(
      text,
      'text overlay must survive when parent has image fill',
    ).toBeDefined();
    expect(extractText(text!.components.text!.doc)).toBe('overlay');
  });
});

describe('convertFigmaTree — image-filled ellipse rounding', () => {
  const imageFill = [
    { type: 'IMAGE', image: { hash: new Uint8Array([1, 2, 3]) } } as never,
  ];

  it('rounds an image-filled ELLIPSE into a circle (avatar photos)', () => {
    // An ELLIPSE with an image fill imports as a rectangular `image` node (the
    // engine has no elliptical image clip), so it must carry a full corner
    // radius to read as a circle instead of a square.
    const avatar = treeNode('ELLIPSE', 'Ellipse 15', {
      size: { x: 46, y: 46 },
      fillPaints: imageFill,
    });
    const { nodes } = convertFigmaTree([avatar], [], new Map());

    const img = nodes.find((n) => n.type === 'image')!;
    expect(
      img,
      'ellipse with image fill imports as an image node',
    ).toBeDefined();
    expect(img.components.cornerRadius?.cornerRadius).toEqual(uniformValue(23)); // 46 / 2 → circle
  });

  it('uses half the SHORTER side for a non-square image-filled ellipse', () => {
    const oval = treeNode('ELLIPSE', 'Oval', {
      size: { x: 60, y: 40 },
      fillPaints: imageFill,
    });
    const { nodes } = convertFigmaTree([oval], [], new Map());
    const img = nodes.find((n) => n.type === 'image')!;
    expect(img.components.cornerRadius?.cornerRadius).toEqual(uniformValue(20)); // min(60,40) / 2
  });

  it("keeps a rectangle image's authored corner radius (not forced to a circle)", () => {
    const rect = treeNode('ROUNDED_RECTANGLE', 'Figma - png', {
      size: { x: 70, y: 70 },
      cornerRadius: 13,
      fillPaints: imageFill,
    });
    const { nodes } = convertFigmaTree([rect], [], new Map());
    const img = nodes.find((n) => n.type === 'image')!;
    expect(img.components.cornerRadius?.cornerRadius).toEqual(uniformValue(13));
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
