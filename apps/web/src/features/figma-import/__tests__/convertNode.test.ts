import { describe, it, expect } from 'vitest';
import { convertFigmaTree } from '../convertNode';
import type { FigmaTreeNode } from '../buildTree';

function treeNode(
  type: string,
  name: string,
  overrides: Partial<FigmaTreeNode['node']> = {},
  children: FigmaTreeNode[] = [],
): FigmaTreeNode {
  return {
    type,
    node: {
      name,
      transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
      size: { x: 100, y: 100 },
      ...overrides,
    } as FigmaTreeNode['node'],
    children,
  };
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
    expect(textNode?.components.text?.content).toBe('Hello');
  });

  it('preserves TEXT children of a RECTANGLE (currently broken)', () => {
    // Figma can nest text inside a rectangle in some configurations —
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
    expect(textNode?.components.text?.content).toBe('Click me');
  });

  it('preserves children of an ELLIPSE', () => {
    const ellipseWithText = treeNode('ELLIPSE', 'Badge', {}, [
      treeNode('TEXT', 'label', { textData: { characters: 'label' } }),
    ]);
    const { nodes } = convertFigmaTree([ellipseWithText], [], new Map());
    expect(nodes.find((n) => n.type === 'text')).toBeDefined();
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
    expect(text?.components.text?.content).toBe('overlay');
  });
});
