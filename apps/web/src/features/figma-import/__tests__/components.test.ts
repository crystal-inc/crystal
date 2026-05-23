import { describe, it, expect } from 'vitest';
import { convertFigmaTree, buildComponentLibrary } from '../convertNode';
import { treeNode } from './_fixtures';
import { hasComponent } from '@repo/engine/nodes';
import type { FigmaGUID } from '../parseFigFile';

function makeGuid(localID: number): FigmaGUID {
  return { sessionID: 0, localID };
}

describe('component flag routing (task 1)', () => {
  it('marks a COMPONENT_SET with both componentSet and component flags', () => {
    const set = treeNode('COMPONENT_SET', 'Button', {}, [
      treeNode('COMPONENT', 'Primary'),
      treeNode('COMPONENT', 'Secondary'),
    ]);
    const { nodes } = convertFigmaTree([set], [], new Map());
    const setNode = nodes.find((n) => n.name === 'Button');
    expect(setNode, 'set must be present').toBeDefined();
    expect(hasComponent(setNode!, 'componentSet')).toBe(true);
    expect(hasComponent(setNode!, 'component')).toBe(true);
  });

  it('marks COMPONENT children of a COMPONENT_SET with the component flag', () => {
    const set = treeNode('COMPONENT_SET', 'Button', {}, [
      treeNode('COMPONENT', 'Primary'),
      treeNode('COMPONENT', 'Secondary'),
    ]);
    const { nodes } = convertFigmaTree([set], [], new Map());
    const primary = nodes.find((n) => n.name === 'Primary');
    const secondary = nodes.find((n) => n.name === 'Secondary');
    expect(hasComponent(primary!, 'component')).toBe(true);
    expect(hasComponent(secondary!, 'component')).toBe(true);
    expect(hasComponent(primary!, 'componentSet')).toBe(false);
  });

  it('marks SYMBOL the same way as COMPONENT (Sketch-era naming)', () => {
    const symbol = treeNode('SYMBOL', 'Icon');
    const { nodes } = convertFigmaTree([symbol], [], new Map());
    const iconNode = nodes.find((n) => n.name === 'Icon');
    expect(hasComponent(iconNode!, 'component')).toBe(true);
  });

  it('leaves regular FRAMEs without component flags', () => {
    const frame = treeNode('FRAME', 'Group', {}, [treeNode('FRAME', 'Inner')]);
    const { nodes } = convertFigmaTree([frame], [], new Map());
    expect(nodes.every((n) => !hasComponent(n, 'componentSet'))).toBe(true);
    expect(nodes.every((n) => !hasComponent(n, 'component'))).toBe(true);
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
    expect(hasComponent(root, 'component')).toBe(true);

    const variant = nodes.find((n) => n.name === 'MyButton')!;
    expect(variant.parentId).toBe(root.id);
    expect(hasComponent(variant, 'component')).toBe(true);

    expect(root.components.transform).toMatchObject({ x: 50, y: 100, width: 120, height: 40 });
    expect(variant.components.transform).toMatchObject({ x: 0, y: 0, width: 120, height: 40 });

    expect(root.components.componentSet!.defaultVariantId).toBe(variant.id);
  });

  it('gives the synthetic Set no fill (it is an organizational container, not a white background)', () => {
    const standalone = treeNode('COMPONENT', 'MyIcon', { size: { x: 24, y: 24 } });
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
    const instance = treeNode('INSTANCE', 'PrimaryUse', { componentID: variantGuid });
    const { nodes } = convertFigmaTree([set, instance], [], new Map());

    const setNode = nodes.find((n) => n.name === 'Button')!;
    const variantNode = nodes.find((n) => n.name === 'Primary')!;
    const instanceNode = nodes.find((n) => n.name === 'PrimaryUse')!;

    expect(hasComponent(instanceNode, 'instance')).toBe(true);
    expect(instanceNode.components.instance).toEqual({
      mainComponentId: setNode.id,
      activeVariantId: variantNode.id,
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
      mainComponentId: synthetic.id,
      activeVariantId: variant.id,
    });
  });

  it('leaves INSTANCE dangling (empty refs) when componentID is missing', () => {
    const instance = treeNode('INSTANCE', 'Orphan');
    const { nodes } = convertFigmaTree([instance], [], new Map());
    const inst = nodes.find((n) => n.name === 'Orphan')!;
    expect(inst.components.instance).toEqual({ mainComponentId: '', activeVariantId: '' });
  });

  it('leaves INSTANCE dangling when componentID points at a guid not in the imported tree', () => {
    const instance = treeNode('INSTANCE', 'Stranger', { componentID: makeGuid(999) });
    const { nodes } = convertFigmaTree([instance], [], new Map());
    const inst = nodes.find((n) => n.name === 'Stranger')!;
    expect(inst.components.instance).toEqual({ mainComponentId: '', activeVariantId: '' });
  });
});

describe('cross-canvas instance flatten (task 5)', () => {
  it('flattens a childless INSTANCE whose component lives on another canvas', () => {
    const compGuid = makeGuid(50);
    const component = treeNode('COMPONENT', 'LibIcon', { guid: compGuid, size: { x: 24, y: 24 } }, [
      treeNode('RECTANGLE', 'glyph', { size: { x: 10, y: 10 } }),
    ]);
    // Library built from a DIFFERENT canvas than the one we convert below.
    const library = buildComponentLibrary([treeNode('CANVAS', 'lib', {}, [component])]);
    const instance = treeNode('INSTANCE', 'IconUse', { componentID: compGuid, size: { x: 24, y: 24 } });

    // The converted canvas holds ONLY the instance — its component is cross-canvas.
    const { nodes } = convertFigmaTree([instance], [], new Map(), library);

    const inst = nodes.find((n) => n.name === 'IconUse')!;
    expect(hasComponent(inst, 'instance'), 'cross-canvas instance flattens → no instance marker').toBe(false);
    const glyph = nodes.find((n) => n.name === 'glyph');
    expect(glyph, 'component content inlined as child').toBeDefined();
    expect(glyph!.parentId).toBe(inst.id);
  });

  it('applies an instance fillPaints override to the matching flattened descendant', () => {
    const compGuid = makeGuid(100);
    const glyphGuid = makeGuid(200);
    const component = treeNode('COMPONENT', 'IconComp', { guid: compGuid, size: { x: 24, y: 24 } }, [
      treeNode('VECTOR', 'glyph', { guid: glyphGuid, size: { x: 10, y: 10 }, fillPaints: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0, a: 1 }, visible: true }] }),
    ]);
    const library = buildComponentLibrary([treeNode('CANVAS', 'lib', {}, [component])]);
    const instance = treeNode('INSTANCE', 'IconUse', {
      symbolData: {
        symbolID: compGuid,
        symbolOverrides: [
          { guidPath: { guids: [glyphGuid] }, fillPaints: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 }, visible: true }] },
        ],
      },
      size: { x: 24, y: 24 },
    });

    const { nodes } = convertFigmaTree([instance], [], new Map(), library);

    const glyph = nodes.find((n) => n.name === 'glyph')!;
    expect(glyph, 'flattened glyph exists').toBeDefined();
    const paint = glyph.components.fills?.fills[0]?.paint;
    expect(paint, 'override recolors the glyph to white').toMatchObject({ type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } });
  });

  it('keeps an INSTANCE whose component is on the SAME canvas (resolved, not flattened)', () => {
    const compGuid = makeGuid(60);
    const component = treeNode('COMPONENT', 'SameComp', { guid: compGuid, size: { x: 24, y: 24 } }, [
      treeNode('RECTANGLE', 'g', {}),
    ]);
    const instance = treeNode('INSTANCE', 'SameUse', { componentID: compGuid });
    const library = buildComponentLibrary([treeNode('CANVAS', 'c', {}, [component, instance])]);

    const { nodes } = convertFigmaTree([component, instance], [], new Map(), library);

    const inst = nodes.find((n) => n.name === 'SameUse')!;
    expect(hasComponent(inst, 'instance'), 'same-canvas instance stays an instance').toBe(true);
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
    expect(synthetic.components.componentSet!.defaultVariantId).toBe(variant.id);
  });
});
