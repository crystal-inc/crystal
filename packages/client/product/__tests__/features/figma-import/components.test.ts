import { describe, it, expect } from 'vitest';
import {
  convertFigmaTree,
  buildComponentLibrary,
} from '@/features/figma-import/convertNode';
import { treeNode } from './_fixtures';
import { hasComponent } from '@repo/engine/nodes';
import type { FigmaGUID } from '@/features/figma-import/parseFigFile';

function makeGuid(localID: number): FigmaGUID {
  return { sessionID: 0, localID };
}

/** Build a commandsBlob from [tag, ...floats] tuples (1=MOVE 2=LINE 0=CLOSE). */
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

const WHITE_FILL = {
  type: 'SOLID',
  color: { r: 1, g: 1, b: 1, a: 1 },
  visible: true,
};
const triangle = () => cmdBlob([1, 0, 0], [2, 10, 0], [2, 0, 10], [0]); // bbox 0,0,10,10 / 3 verts
const square = () => cmdBlob([1, 0, 0], [2, 4, 0], [2, 4, 8], [2, 0, 8], [0]); // bbox 0,0,4,8 / 4 verts

describe('explicit component role routing', () => {
  it('marks a COMPONENT_SET as a set and not as one of its variants', () => {
    const set = treeNode('COMPONENT_SET', 'Button', {}, [
      treeNode('COMPONENT', 'Primary'),
      treeNode('COMPONENT', 'Secondary'),
    ]);
    const { nodes } = convertFigmaTree([set], [], new Map());
    const setNode = nodes.find((n) => n.name === 'Button');
    expect(setNode, 'set must be present').toBeDefined();
    expect(hasComponent(setNode!, 'componentSet')).toBe(true);
    expect(hasComponent(setNode!, 'componentVariant')).toBe(false);
  });

  it('marks COMPONENT children of a COMPONENT_SET with the component flag', () => {
    const set = treeNode('COMPONENT_SET', 'Button', {}, [
      treeNode('COMPONENT', 'Primary'),
      treeNode('COMPONENT', 'Secondary'),
    ]);
    const { nodes } = convertFigmaTree([set], [], new Map());
    const primary = nodes.find((n) => n.name === 'Primary');
    const secondary = nodes.find((n) => n.name === 'Secondary');
    expect(hasComponent(primary!, 'componentVariant')).toBe(true);
    expect(hasComponent(secondary!, 'componentVariant')).toBe(true);
    expect(hasComponent(primary!, 'componentSet')).toBe(false);
  });

  it('marks SYMBOL the same way as COMPONENT (Sketch-era naming)', () => {
    const symbol = treeNode('SYMBOL', 'Icon');
    const { nodes } = convertFigmaTree([symbol], [], new Map());
    const iconNode = nodes.find((n) => n.name === 'Icon');
    expect(hasComponent(iconNode!, 'componentVariant')).toBe(true);
  });

  it('leaves regular FRAMEs without component flags', () => {
    const frame = treeNode('FRAME', 'Group', {}, [treeNode('FRAME', 'Inner')]);
    const { nodes } = convertFigmaTree([frame], [], new Map());
    expect(nodes.every((n) => !hasComponent(n, 'componentSet'))).toBe(true);
    expect(nodes.every((n) => !hasComponent(n, 'componentVariant'))).toBe(true);
  });

  it('assigns matching logical layer ids across imported variants', () => {
    const set = treeNode('COMPONENT_SET', 'Button', {}, [
      treeNode('COMPONENT', 'State=Default', {}, [
        treeNode('FRAME', 'Content', {}, [treeNode('TEXT', 'Label')]),
      ]),
      treeNode('COMPONENT', 'State=Hover', {}, [
        treeNode('FRAME', 'Content', {}, [treeNode('TEXT', 'Label')]),
      ]),
    ]);
    const { nodes } = convertFigmaTree([set], [], new Map());
    const variants = nodes.filter((node) =>
      hasComponent(node, 'componentVariant'),
    );
    const descendants = variants.map((variant) => {
      const content = nodes.find(
        (node) => node.parentId === variant.id && node.name === 'Content',
      )!;
      const label = nodes.find(
        (node) => node.parentId === content.id && node.name === 'Label',
      )!;
      return { content, label };
    });

    expect(descendants).toHaveLength(2);
    expect(descendants[0]!.content.components.componentLayer?.id).toBeDefined();
    expect(descendants[0]!.content.components.componentLayer?.id).toBe(
      descendants[1]!.content.components.componentLayer?.id,
    );
    expect(descendants[0]!.label.components.componentLayer?.id).toBe(
      descendants[1]!.label.components.componentLayer?.id,
    );
    expect(
      variants.every((variant) => !variant.components.componentLayer),
    ).toBe(true);
  });
});

describe('synthetic ComponentSet wrap (task 2)', () => {
  it('wraps a standalone COMPONENT in a synthetic Set named "variant-set"', () => {
    const standalone = treeNode('COMPONENT', 'MyButton', {
      transform: { m00: 1, m01: 0, m02: 50, m10: 0, m11: 1, m12: 100 },
      size: { x: 120, y: 40 },
    });
    const { nodes, rootIds } = convertFigmaTree([standalone], [], new Map());

    expect(rootIds).toHaveLength(1);
    const root = nodes.find((n) => n.id === rootIds[0])!;
    expect(root.name).toBe('variant-set');
    expect(hasComponent(root, 'componentSet')).toBe(true);
    expect(hasComponent(root, 'componentVariant')).toBe(false);

    const variant = nodes.find((n) => n.name === 'MyButton')!;
    expect(variant.parentId).toBe(root.id);
    expect(hasComponent(variant, 'componentVariant')).toBe(true);

    expect(root.components.transform).toMatchObject({
      x: 50,
      y: 100,
      width: 120,
      height: 40,
    });
    expect(variant.components.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 120,
      height: 40,
    });

    expect(root.components.componentSet!.defaultVariantId).toBe(variant.id);
  });

  it('gives the synthetic Set no fill (it is an organizational container, not a white background)', () => {
    const standalone = treeNode('COMPONENT', 'MyIcon', {
      size: { x: 24, y: 24 },
    });
    const { nodes } = convertFigmaTree([standalone], [], new Map());
    const root = nodes.find((n) => n.name === 'variant-set')!;
    // createNode('frame') seeds a default white fill; the wrapper must drop it
    // so component instances don't render an opaque white square behind the icon.
    expect(root.components.fills?.fills ?? []).toHaveLength(0);
  });

  it('does NOT wrap a COMPONENT that already lives inside a COMPONENT_SET', () => {
    const set = treeNode('COMPONENT_SET', 'Button', {}, [
      treeNode('COMPONENT', 'Primary'),
    ]);
    const { nodes, rootIds } = convertFigmaTree([set], [], new Map());

    const root = nodes.find((n) => n.id === rootIds[0])!;
    expect(root.name).toBe('Button');
    const primary = nodes.find((n) => n.name === 'Primary')!;
    expect(primary.parentId).toBe(root.id);

    expect(nodes.find((n) => n.name === 'variant-set')).toBeUndefined();
  });

  it('wraps a COMPONENT inside a non-Set FRAME parent (the FRAME is not a COMPONENT_SET)', () => {
    const frame = treeNode('FRAME', 'Page', {}, [
      treeNode('COMPONENT', 'Card'),
    ]);
    const { nodes } = convertFigmaTree([frame], [], new Map());

    const card = nodes.find((n) => n.name === 'Card')!;
    const synthetic = nodes.find((n) => n.name === 'variant-set')!;
    const page = nodes.find((n) => n.name === 'Page')!;

    expect(synthetic, 'synthetic set must exist').toBeDefined();
    expect(synthetic.parentId).toBe(page.id);
    expect(card.parentId).toBe(synthetic.id);
  });

  it('keeps a synthetic Set as a valid direct child of an Auto Layout frame', () => {
    const frame = treeNode(
      'FRAME',
      'Auto Layout components',
      {
        size: { x: 200, y: 100 },
        transform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
        stackMode: 'HORIZONTAL',
        stackPrimaryAlignItems: 'MIN',
        stackPrimarySizing: 'FIXED',
        stackCounterSizing: 'FIXED',
      },
      [
        treeNode('COMPONENT', 'Card', {
          size: { x: 80, y: 40 },
          transform: {
            m00: 1,
            m01: 0,
            m02: 10,
            m10: 0,
            m11: 1,
            m12: 10,
          },
        }),
      ],
    );

    const { nodes } = convertFigmaTree([frame], [], new Map());
    const parent = nodes.find(
      (node) => node.name === 'Auto Layout components',
    )!;
    const synthetic = nodes.find((node) => node.name === 'variant-set')!;
    expect(synthetic.parentId).toBe(parent.id);
    expect(parent.components.children?.flexLayout).not.toBeNull();
  });

  it('preserves children of a standalone COMPONENT under the variant (not the synthetic Set)', () => {
    const standalone = treeNode('COMPONENT', 'Card', {}, [
      treeNode('TEXT', 'label', { textData: { characters: 'label' } }),
    ]);
    const { nodes } = convertFigmaTree([standalone], [], new Map());

    const variant = nodes.find((n) => n.name === 'Card')!;
    const label = nodes.find((n) => n.name === 'label')!;
    expect(label.parentId).toBe(variant.id);
  });
});

describe('instance resolution (task 3)', () => {
  it('links an INSTANCE to the engine Set + variant for a real COMPONENT_SET', () => {
    const variantGuid = makeGuid(1);
    const set = treeNode('COMPONENT_SET', 'Button', { guid: makeGuid(10) }, [
      treeNode('COMPONENT', 'Primary', { guid: variantGuid }),
      treeNode('COMPONENT', 'Secondary', { guid: makeGuid(2) }),
    ]);
    const instance = treeNode('INSTANCE', 'PrimaryUse', {
      componentID: variantGuid,
    });
    const { nodes } = convertFigmaTree([set, instance], [], new Map());

    const setNode = nodes.find((n) => n.name === 'Button')!;
    const variantNode = nodes.find((n) => n.name === 'Primary')!;
    const instanceNode = nodes.find((n) => n.name === 'PrimaryUse')!;

    expect(hasComponent(instanceNode, 'instance')).toBe(true);
    expect(instanceNode.components.instance).toEqual({
      componentSetId: setNode.id,
      variantId: variantNode.id,
    });
  });

  it('links an INSTANCE pointing at a standalone COMPONENT to its synthetic Set', () => {
    const variantGuid = makeGuid(1);
    const standalone = treeNode('COMPONENT', 'Card', { guid: variantGuid });
    const instance = treeNode('INSTANCE', 'Use', { componentID: variantGuid });
    const { nodes } = convertFigmaTree([standalone, instance], [], new Map());

    const variant = nodes.find((n) => n.name === 'Card')!;
    const synthetic = nodes.find((n) => n.name === 'variant-set')!;
    const inst = nodes.find((n) => n.name === 'Use')!;

    expect(inst.components.instance).toEqual({
      componentSetId: synthetic.id,
      variantId: variant.id,
    });
  });

  it('leaves INSTANCE dangling (empty refs) when componentID is missing', () => {
    const instance = treeNode('INSTANCE', 'Orphan');
    const { nodes } = convertFigmaTree([instance], [], new Map());
    const inst = nodes.find((n) => n.name === 'Orphan')!;
    expect(inst.components.instance).toEqual({
      componentSetId: '',
      variantId: '',
    });
  });

  it('leaves INSTANCE dangling when componentID points at a guid not in the imported tree', () => {
    const instance = treeNode('INSTANCE', 'Stranger', {
      componentID: makeGuid(999),
    });
    const { nodes } = convertFigmaTree([instance], [], new Map());
    const inst = nodes.find((n) => n.name === 'Stranger')!;
    expect(inst.components.instance).toEqual({
      componentSetId: '',
      variantId: '',
    });
  });
});

describe('cross-canvas instance flatten (task 5)', () => {
  it('flattens a childless INSTANCE whose component lives on another canvas', () => {
    const compGuid = makeGuid(50);
    const component = treeNode(
      'COMPONENT',
      'LibIcon',
      { guid: compGuid, size: { x: 24, y: 24 } },
      [treeNode('RECTANGLE', 'glyph', { size: { x: 10, y: 10 } })],
    );
    // Library built from a DIFFERENT canvas than the one we convert below.
    const library = buildComponentLibrary([
      treeNode('CANVAS', 'lib', {}, [component]),
    ]);
    const instance = treeNode('INSTANCE', 'IconUse', {
      componentID: compGuid,
      size: { x: 24, y: 24 },
    });

    // The converted canvas holds ONLY the instance — its component is cross-canvas.
    const { nodes } = convertFigmaTree([instance], [], new Map(), library);

    const inst = nodes.find((n) => n.name === 'IconUse')!;
    expect(
      hasComponent(inst, 'instance'),
      'cross-canvas instance flattens → no instance marker',
    ).toBe(false);
    const glyph = nodes.find((n) => n.name === 'glyph');
    expect(glyph, 'component content inlined as child').toBeDefined();
    expect(glyph!.parentId).toBe(inst.id);
  });

  it('flattens an INSTANCE whose component is on the SAME canvas to editable content', () => {
    const compGuid = makeGuid(60);
    const component = treeNode(
      'COMPONENT',
      'SameComp',
      { guid: compGuid, size: { x: 24, y: 24 } },
      [treeNode('RECTANGLE', 'g', {})],
    );
    const instance = treeNode('INSTANCE', 'SameUse', { componentID: compGuid });
    const library = buildComponentLibrary([
      treeNode('CANVAS', 'c', {}, [component, instance]),
    ]);

    const { nodes } = convertFigmaTree(
      [component, instance],
      [],
      new Map(),
      library,
    );

    const inst = nodes.find((n) => n.name === 'SameUse')!;
    // Imported instances are inlined as editable vector content (not kept as a
    // non-selectable texture-snapshot instance) — same-canvas included.
    expect(
      hasComponent(inst, 'instance'),
      'same-canvas instance is flattened, not kept as an instance',
    ).toBe(false);
    const inlined = nodes.find((n) => n.name === 'g' && n.parentId === inst.id);
    expect(
      inlined,
      "the component's content is inlined as an editable child",
    ).toBeDefined();
  });
});

describe('instance fill overrides (derived geometry bridge)', () => {
  const BLACK_FILL = {
    type: 'SOLID',
    color: { r: 0, g: 0, b: 0, a: 1 },
    visible: true,
  };
  const GRAY_FILL = {
    type: 'SOLID',
    color: { r: 0.5, g: 0.5, b: 0.5, a: 1 },
    visible: true,
  };
  const PURPLE_FILL = {
    type: 'SOLID',
    color: { r: 0.4, g: 0.3, b: 1, a: 1 },
    visible: true,
  };
  const tx = (x: number, y: number) => ({
    m00: 1,
    m01: 0,
    m02: x,
    m10: 0,
    m11: 1,
    m12: y,
  });

  // Component "Icon" 24×24 → frame "inner" @(3,6) 18×12 → vector "glyph" @(0,0) 18×12 (base black).
  // Mirrors a real icon: the content sits offset (centered) inside the 24×24 frame.
  function iconLibrary() {
    const glyph = treeNode('VECTOR', 'glyph', {
      guid: makeGuid(52),
      transform: tx(0, 0),
      size: { x: 18, y: 12 },
      fillGeometry: [{ commandsBlob: 0 }],
      fillPaints: [BLACK_FILL],
    });
    const inner = treeNode(
      'FRAME',
      'inner',
      {
        guid: makeGuid(51),
        transform: tx(3, 6),
        size: { x: 18, y: 12 },
      },
      [glyph],
    );
    const comp = treeNode(
      'COMPONENT',
      'Icon',
      { guid: makeGuid(50), size: { x: 24, y: 24 } },
      [inner],
    );
    return buildComponentLibrary([treeNode('CANVAS', 'lib', {}, [comp])]);
  }

  it('flattens a cross-canvas component preserving the content position offset', () => {
    const instance = treeNode('INSTANCE', 'Use', {
      symbolData: { symbolID: makeGuid(50) },
      size: { x: 24, y: 24 },
    });
    const { nodes } = convertFigmaTree(
      [instance],
      [{ bytes: triangle() }],
      new Map(),
      iconLibrary(),
    );

    const inner = nodes.find((n) => n.name === 'inner')!;
    // The (3,6) content offset from the component frame must survive flattening —
    // this is what positions the icon correctly inside the instance.
    expect(inner.components.transform).toMatchObject({
      x: 3,
      y: 6,
      width: 18,
      height: 12,
    });
    const glyph = nodes.find((n) => n.name === 'glyph')!;
    expect(glyph.parentId).toBe(inner.id);
  });

  it('scales flattened content when the instance is smaller than the component', () => {
    // Component "Icon" is 24×24; this instance is 12×12 (scale 0.5). Without
    // scaling, the component's 24-space content overflows the 12×12 instance.
    const instance = treeNode('INSTANCE', 'Use', {
      symbolData: { symbolID: makeGuid(50) },
      size: { x: 12, y: 12 },
    });
    const { nodes } = convertFigmaTree(
      [instance],
      [{ bytes: triangle() }],
      new Map(),
      iconLibrary(),
    );

    const inner = nodes.find((n) => n.name === 'inner')!;
    // (3,6,18,12) authored in the 24×24 component → halved into the 12×12 instance.
    expect(inner.components.transform).toMatchObject({
      x: 1.5,
      y: 3,
      width: 9,
      height: 6,
    });

    const glyph = nodes.find((n) => n.name === 'glyph')!;
    const xs = glyph.components.path!.subPaths.flatMap((sp) =>
      sp.vertices.map((v) => v.x),
    );
    // triangle spans x 0..10 in component space → 0..5 after the 0.5 scale.
    expect(Math.max(...xs)).toBeCloseTo(5, 5);
  });

  it('recolors the matching flattened piece via the derived geometry bridge (different guid space)', () => {
    // Override + derived use a DIFFERENT guid space (151/152) than the component
    // definition (51/52) — the real-world case a direct guid match cannot solve.
    const instance = treeNode('INSTANCE', 'Use', {
      size: { x: 24, y: 24 },
      symbolData: {
        symbolID: makeGuid(50),
        symbolOverrides: [
          { guidPath: { guids: [makeGuid(152)] }, fillPaints: [WHITE_FILL] },
        ],
      },
      derivedSymbolData: [
        {
          guidPath: { guids: [makeGuid(151)] },
          size: { x: 18, y: 12 },
          transform: tx(3, 6),
        },
        {
          guidPath: { guids: [makeGuid(152)] },
          size: { x: 18, y: 12 },
          transform: tx(0, 0),
          fillGeometry: [{ commandsBlob: 0 }],
        },
      ],
    });
    const { nodes } = convertFigmaTree(
      [instance],
      [{ bytes: triangle() }],
      new Map(),
      iconLibrary(),
    );

    const glyph = nodes.find((n) => n.name === 'glyph')!;
    expect(
      glyph.components.fills?.fills[0]?.paint,
      'override recolors glyph white',
    ).toMatchObject({
      type: 'solid',
      color: { r: 1, g: 1, b: 1, a: 1 },
    });
  });

  it('preserves base colors on pieces the override does not target (2-color icon)', () => {
    // Clock-like: circle (base gray) + hand (base white); override recolors ONLY
    // the circle. The hand must keep its base color — derived-rendering would have
    // lost it (no per-piece base), the flatten bridge keeps it.
    // circle = triangle geometry (blob 0), hand = square geometry (blob 1) — distinct
    // signatures so the override (circle) matches its piece, not the hand.
    const circle = treeNode('VECTOR', 'circle', {
      guid: makeGuid(61),
      transform: tx(0, 0),
      size: { x: 24, y: 24 },
      fillGeometry: [{ commandsBlob: 0 }],
      fillPaints: [GRAY_FILL],
    });
    const hand = treeNode('VECTOR', 'hand', {
      guid: makeGuid(62),
      transform: tx(10, 6),
      size: { x: 4, y: 8 },
      fillGeometry: [{ commandsBlob: 1 }],
      fillPaints: [WHITE_FILL],
    });
    const comp = treeNode(
      'COMPONENT',
      'Clock',
      { guid: makeGuid(60), size: { x: 24, y: 24 } },
      [circle, hand],
    );
    const library = buildComponentLibrary([
      treeNode('CANVAS', 'lib', {}, [comp]),
    ]);

    const instance = treeNode('INSTANCE', 'ClockUse', {
      size: { x: 24, y: 24 },
      symbolData: {
        symbolID: makeGuid(60),
        // nested-style derived entries: geometry blob but NO transform/size.
        symbolOverrides: [
          { guidPath: { guids: [makeGuid(161)] }, fillPaints: [PURPLE_FILL] },
        ],
      },
      derivedSymbolData: [
        {
          guidPath: { guids: [makeGuid(161)] },
          fillGeometry: [{ commandsBlob: 0 }],
        },
        {
          guidPath: { guids: [makeGuid(162)] },
          fillGeometry: [{ commandsBlob: 1 }],
        },
      ],
    });
    const { nodes } = convertFigmaTree(
      [instance],
      [{ bytes: triangle() }, { bytes: square() }],
      new Map(),
      library,
    );

    const circleN = nodes.find((n) => n.name === 'circle')!;
    const handN = nodes.find((n) => n.name === 'hand')!;
    expect(
      circleN.components.fills?.fills[0]?.paint,
      'override recolors circle',
    ).toMatchObject({
      type: 'solid',
      color: { r: 0.4, g: 0.3, b: 1, a: 1 },
    });
    expect(
      handN.components.fills?.fills[0]?.paint,
      'untargeted hand keeps base white',
    ).toMatchObject({
      type: 'solid',
      color: { r: 1, g: 1, b: 1, a: 1 },
    });
  });
});

describe('default variant resolution (task 4)', () => {
  it('sets defaultVariantId to the first variant in document order', () => {
    const set = treeNode('COMPONENT_SET', 'Button', {}, [
      treeNode('COMPONENT', 'Primary'),
      treeNode('COMPONENT', 'Secondary'),
      treeNode('COMPONENT', 'Tertiary'),
    ]);
    const { nodes } = convertFigmaTree([set], [], new Map());
    const setNode = nodes.find((n) => n.name === 'Button')!;
    const primary = nodes.find((n) => n.name === 'Primary')!;
    expect(setNode.components.componentSet!.defaultVariantId).toBe(primary.id);
  });

  it('leaves defaultVariantId empty when a COMPONENT_SET has no variant children', () => {
    const set = treeNode('COMPONENT_SET', 'Empty');
    const { nodes } = convertFigmaTree([set], [], new Map());
    const setNode = nodes.find((n) => n.name === 'Empty')!;
    expect(setNode.components.componentSet!.defaultVariantId).toBe('');
  });

  it('does not touch synthetic Sets (their defaultVariantId is already populated)', () => {
    const standalone = treeNode('COMPONENT', 'Card');
    const { nodes } = convertFigmaTree([standalone], [], new Map());
    const synthetic = nodes.find((n) => n.name === 'variant-set')!;
    const variant = nodes.find((n) => n.name === 'Card')!;
    expect(synthetic.components.componentSet!.defaultVariantId).toBe(
      variant.id,
    );
  });
});
