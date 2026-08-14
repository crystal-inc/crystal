import { describe, expect, it } from 'vitest';
import { NODE_TYPES } from '../../src/nodes';
import { createNode } from '../../src/nodes/factory';
import { createTestNode } from '../../src/testing';
import { describeAccessibleNode } from '../../src/accessibility';
import { ACCESSIBILITY_NODE_CASES } from './_nodeTypeCorpus';

const IDLE = { selected: false, editing: false } as const;

describe('describeAccessibleNode', () => {
  it('derives identity, name, visibility, lock, and runtime state from canonical owners', () => {
    const node = createNode('rect', {
      appearance: { visible: false, locked: true },
      transform: { x: 20, y: 30, width: 100, height: 80, rotation: 15 },
    });
    node.name = 'Movable rectangle';

    expect(describeAccessibleNode(node, { selected: true, editing: false })).toMatchObject({
      id: node.id,
      parentId: null,
      name: 'Movable rectangle',
      role: 'img',
      hidden: true,
      disabled: true,
      selected: true,
      editing: false,
      textEditable: false,
      localTransform: node.components.transform,
    });
  });

  it('has a corpus row for every runtime node type', () => {
    expect([...NODE_TYPES].sort()).toEqual(ACCESSIBILITY_NODE_CASES.map((c) => c.type).sort());
  });

  describe.each(ACCESSIBILITY_NODE_CASES)('$type', ({ type, role, name }) => {
    it(`projects role "${role}" and default name "${name}"`, () => {
      const node = createTestNode(type);
      const descriptor = describeAccessibleNode(node, IDLE);

      expect(descriptor.role).toBe(role);
      expect(descriptor.name).toBe(name);
      // The projected name is exactly the node's own default name.
      expect(descriptor.name).toBe(createTestNode(type).name);
    });

    it('reports parentId as null at the root and as the link when parented', () => {
      const root = createTestNode(type);
      expect(describeAccessibleNode(root, IDLE).parentId).toBeNull();

      const child = createTestNode(type);
      child.parentId = 'parent-1';
      expect(describeAccessibleNode(child, IDLE).parentId).toBe('parent-1');
    });

    it('hides only when the node is invisible', () => {
      const visible = createTestNode(type, {
        appearance: { visible: true },
      });
      expect(describeAccessibleNode(visible, IDLE).hidden).toBe(false);

      const invisible = createTestNode(type, {
        appearance: { visible: false },
      });
      expect(describeAccessibleNode(invisible, IDLE).hidden).toBe(true);
    });

    it('disables only when the node is locked', () => {
      const unlocked = createTestNode(type, {
        appearance: { locked: false },
      });
      expect(describeAccessibleNode(unlocked, IDLE).disabled).toBe(false);

      const locked = createTestNode(type, {
        appearance: { locked: true },
      });
      expect(describeAccessibleNode(locked, IDLE).disabled).toBe(true);
    });

    it('marks textEditable only for the text type', () => {
      const node = createTestNode(type);
      expect(describeAccessibleNode(node, IDLE).textEditable).toBe(type === 'text');
    });

    it('carries the horizontal flip through localTransform', () => {
      const upright = createNode(type, { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
      expect(describeAccessibleNode(upright, IDLE).localTransform.flipHorizontal).toBeUndefined();

      const flipped = createNode(type, { transform: { flipHorizontal: true, x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
      expect(describeAccessibleNode(flipped, IDLE).localTransform.flipHorizontal).toBe(true);
    });

    it('exposes the node transform as localTransform by identity', () => {
      // `skew` is in the fixture because the accessibility mirror renders the
      // descriptor and nothing else: a shear that stopped here would leave the
      // mirror reporting an unsheared box, and every measurement taken through it
      // would agree with itself while disagreeing with the canvas.
      const node = createNode(type, {
        transform: { x: 12, y: 34, width: 56, height: 78, rotation: 15, skew: 25 },
      });
      const descriptor = describeAccessibleNode(node, IDLE);

      expect(descriptor.localTransform).toBe(node.components.transform);
      expect(descriptor.localTransform).toMatchObject({
        x: 12,
        y: 34,
        width: 56,
        height: 78,
        rotation: 15,
        skew: 25,
      });
    });
  });

  it.each([
    {
      source: 'clipContent is true',
      node: () =>
        createTestNode('frame', { children: { clipContent: true } }),
      expected: true,
    },
    {
      source: 'clipContent is false',
      node: () =>
        createTestNode('frame', { children: { clipContent: false } }),
      expected: false,
    },
    {
      source: 'clipContent is undefined',
      node: () => createTestNode('frame', { children: {} }),
      expected: false,
    },
    {
      source: 'the node has no children component',
      node: () => createTestNode('rect'),
      expected: false,
    },
  ])('projects clipsChildren as $expected when $source', ({ node, expected }) => {
    expect(describeAccessibleNode(node(), IDLE).clipsChildren).toBe(expected);
  });
});
