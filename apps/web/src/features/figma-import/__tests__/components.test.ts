import { describe, it, expect } from 'vitest';
import { convertFigmaTree } from '../convertNode';
import { treeNode } from './_fixtures';
import { hasComponent } from '@repo/engine/nodes';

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
    expect(setNode!.components.componentSet!.defaultVariantId).toBe(''); // resolved in task 4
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
