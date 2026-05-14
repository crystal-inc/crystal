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
