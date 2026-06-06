import { describe, it, expect } from 'vitest';
import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import type { TextComponent } from '@repo/engine/nodes';
import { convertFigmaTree } from '@/features/figma-import/convertNode';
import { treeNode } from './_fixtures';

/** Extract the plain text characters from a TextComponent's PM doc. */
function extractText(doc: TextComponent['doc']): string {
  const json = yXmlFragmentToProsemirrorJSON(doc) as {
    content?: Array<{ content?: Array<{ text?: string }> }>;
  };
  return (json.content ?? [])
    .flatMap(p => p.content ?? [])
    .map(run => run.text ?? '')
    .join('');
}

describe('convertFigmaTree — orphaned children on non-frame shapes', () => {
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
    const tree = treeNode('SECTION', 'My Section', { size: { x: 200, y: 200 } });
    const result = convertFigmaTree([tree], [], new Map());
    const section = result.nodes.find(n => n.type === 'section');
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
      expect(n.components.appearance.locked, `${n.name} must import unlocked`).toBe(false);
    }
  });

  it('attaches effects to a SECTION even though section has no default effects component', () => {
    const tree = treeNode('SECTION', 'Shadowed', {
      size: { x: 200, y: 200 },
      effects: [
        { type: 'DROP_SHADOW', radius: 4, color: { r: 0, g: 0, b: 0, a: 0.5 }, offset: { x: 0, y: 2 }, visible: true },
      ],
    });
    const result = convertFigmaTree([tree], [], new Map());
    const section = result.nodes.find(n => n.type === 'section')!;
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
    const text = result.nodes.find(n => n.type === 'text')!;
    expect(text.components.strokes?.strokes).toHaveLength(1);
    expect(text.components.strokes!.strokes[0].width).toBe(2);
  });

  it('does not attach an empty strokes component to a text node without strokes', () => {
    const tree = treeNode('TEXT', 'Plain', { textData: { characters: 'Hi' }, fontSize: 16 });
    const result = convertFigmaTree([tree], [], new Map());
    const text = result.nodes.find(n => n.type === 'text')!;
    expect(text.components.strokes).toBeUndefined();
  });

  it('promotes a section nested in a Figma frame to root with absolute coords', () => {
    const child = treeNode('SECTION', 'Nested', {
      size: { x: 100, y: 100 },
      transform: { m00: 1, m01: 0, m02: 50, m10: 0, m11: 1, m12: 50 },
    });
    const parent = treeNode('FRAME', 'Frame', {
      size: { x: 500, y: 500 },
      transform: { m00: 1, m01: 0, m02: 200, m10: 0, m11: 1, m12: 200 },
    }, [child]);

    const result = convertFigmaTree([parent], [], new Map());
    const section = result.nodes.find(n => n.type === 'section')!;
    expect(section.parentId).toBeNull();
    expect(section.components.transform.x).toBe(250);
    expect(section.components.transform.y).toBe(250);
  });

  it('keeps a section nested inside another section', () => {
    const inner = treeNode('SECTION', 'Inner', {
      size: { x: 50, y: 50 },
      transform: { m00: 1, m01: 0, m02: 20, m10: 0, m11: 1, m12: 20 },
    });
    const outer = treeNode('SECTION', 'Outer', {
      size: { x: 200, y: 200 },
      transform: { m00: 1, m01: 0, m02: 100, m10: 0, m11: 1, m12: 100 },
    }, [inner]);

    const result = convertFigmaTree([outer], [], new Map());
    const innerNode = result.nodes.find(n => n.name === 'Inner')!;
    const outerNode = result.nodes.find(n => n.name === 'Outer')!;
    expect(innerNode.parentId).toBe(outerNode.id);
    expect(innerNode.components.transform.x).toBe(20);
  });

  it('promoted sections appear in rootIds', () => {
    const child = treeNode('SECTION', 'Nested', { size: { x: 100, y: 100 } });
    const parent = treeNode('FRAME', 'Frame', { size: { x: 500, y: 500 } }, [child]);

    const result = convertFigmaTree([parent], [], new Map());
    const section = result.nodes.find(n => n.type === 'section')!;
    expect(result.rootIds).toContain(section.id);
  });

  it("imports a section's backgroundPaints as fills", () => {
    const tree = treeNode('SECTION', 'S', {
      size: { x: 100, y: 100 },
      backgroundPaints: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }] as never,
    });
    const result = convertFigmaTree([tree], [], new Map());
    const section = result.nodes.find(n => n.type === 'section')!;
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
          { type: 'IMAGE', image: { hash: new Uint8Array([1, 2, 3]) } } as never,
        ],
      },
      [treeNode('TEXT', 'overlay', { textData: { characters: 'overlay' } })],
    );

    const { nodes } = convertFigmaTree([imageRectWithText], [], new Map());
    const text = nodes.find((n) => n.type === 'text');
    expect(text, 'text overlay must survive when parent has image fill').toBeDefined();
    expect(extractText(text!.components.text!.doc)).toBe('overlay');
  });
});

describe('convertFigmaTree — image-filled ellipse rounding', () => {
  const imageFill = [{ type: 'IMAGE', image: { hash: new Uint8Array([1, 2, 3]) } } as never];

  it('rounds an image-filled ELLIPSE into a circle (avatar photos)', () => {
    // An ELLIPSE with an image fill imports as a rectangular `image` node (the
    // engine has no elliptical image clip), so it must carry a full corner
    // radius to read as a circle instead of a square.
    const avatar = treeNode('ELLIPSE', 'Ellipse 15', { size: { x: 46, y: 46 }, fillPaints: imageFill });
    const { nodes } = convertFigmaTree([avatar], [], new Map());

    const img = nodes.find((n) => n.type === 'image')!;
    expect(img, 'ellipse with image fill imports as an image node').toBeDefined();
    expect(img.components.cornerRadius?.cornerRadius).toBe(23); // 46 / 2 → circle
  });

  it('uses half the SHORTER side for a non-square image-filled ellipse', () => {
    const oval = treeNode('ELLIPSE', 'Oval', { size: { x: 60, y: 40 }, fillPaints: imageFill });
    const { nodes } = convertFigmaTree([oval], [], new Map());
    const img = nodes.find((n) => n.type === 'image')!;
    expect(img.components.cornerRadius?.cornerRadius).toBe(20); // min(60,40) / 2
  });

  it('keeps a rectangle image\'s authored corner radius (not forced to a circle)', () => {
    const rect = treeNode('ROUNDED_RECTANGLE', 'Figma - png', {
      size: { x: 70, y: 70 }, cornerRadius: 13, fillPaints: imageFill,
    });
    const { nodes } = convertFigmaTree([rect], [], new Map());
    const img = nodes.find((n) => n.type === 'image')!;
    expect(img.components.cornerRadius?.cornerRadius).toBe(13);
  });
});
