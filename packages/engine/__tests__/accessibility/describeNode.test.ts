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

    expect(
      describeAccessibleNode(node, { selected: true, editing: false }),
    ).toMatchObject({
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
    expect([...NODE_TYPES].sort()).toEqual(
      ACCESSIBILITY_NODE_CASES.map((c) => c.type).sort(),
    );
  });

  it.each(
    ACCESSIBILITY_NODE_CASES.filter(
      ({ type }) => type === 'frame' || type === 'rect' || type === 'text',
    ),
  )(
    'projects visibility, authored transforms, and accessibility for $type',
    ({ type, role, name }) => {
      const root = createTestNode(type, {
        appearance: { visible: true, locked: false },
      });
      const rootDescriptor = describeAccessibleNode(root, IDLE);
      expect(rootDescriptor).toMatchObject({
        role,
        name,
        parentId: null,
        hidden: false,
        disabled: false,
        textEditable: type === 'text',
      });
      expect(rootDescriptor.name).toBe(root.name);
      expect(rootDescriptor.localTransform).toBe(root.components.transform);
      expect(rootDescriptor.localTransform.flipHorizontal).toBeUndefined();

      root.parentId = 'parent-1';
      expect(describeAccessibleNode(root, IDLE).parentId).toBe('parent-1');

      const parented = createNode(type, {
        appearance: { visible: false, locked: false },
        transform: {
          x: 12,
          y: 34,
          width: 56,
          height: 78,
          rotation: 15,
          skew: 25,
          flipHorizontal: true,
        },
      });
      parented.parentId = 'parent-1';
      const parentedDescriptor = describeAccessibleNode(parented, IDLE);
      expect(parentedDescriptor).toMatchObject({
        parentId: 'parent-1',
        hidden: true,
        disabled: false,
      });
      // The accessibility mirror uses this transform directly for the node box.
      expect(parentedDescriptor.localTransform).toBe(
        parented.components.transform,
      );
      expect(parentedDescriptor.localTransform).toMatchObject({
        x: 12,
        y: 34,
        width: 56,
        height: 78,
        rotation: 15,
        skew: 25,
        flipHorizontal: true,
      });

      const locked = createTestNode(type, {
        appearance: { visible: true, locked: true },
      });
      expect(describeAccessibleNode(locked, IDLE)).toMatchObject({
        hidden: false,
        disabled: true,
      });
    },
  );

  it.each([
    {
      source: 'clipContent is true',
      node: () => createTestNode('frame', { children: { clipContent: true } }),
      expected: true,
    },
    {
      source: 'clipContent is false',
      node: () => createTestNode('frame', { children: { clipContent: false } }),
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
  ])(
    'projects clipsChildren as $expected when $source',
    ({ node, expected }) => {
      expect(describeAccessibleNode(node(), IDLE).clipsChildren).toBe(expected);
    },
  );
});
