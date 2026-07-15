import { describe, expect, it } from 'vitest';
import {
  NODE_TYPES,
  createNode,
  type AccessibleSceneRole,
  type NodeType,
} from '../../src/nodes';
import { describeAccessibleNode } from '../../src/accessibility';

const EXPECTED_ROLES = {
  frame: 'group',
  group: 'group',
  rect: 'img',
  ellipse: 'img',
  text: 'img',
  line: 'img',
  arrow: 'img',
  image: 'img',
  path: 'img',
  slice: 'img',
  section: 'group',
} as const satisfies Record<NodeType, AccessibleSceneRole>;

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

  it('has explicit semantics for every runtime node type', () => {
    expect([...NODE_TYPES].sort()).toEqual(Object.keys(EXPECTED_ROLES).sort());

    for (const type of NODE_TYPES) {
      expect(describeAccessibleNode(createNode(type), { selected: false, editing: false }).role)
        .toBe(EXPECTED_ROLES[type]);
    }
  });

  it.each([
    {
      source: 'clipContent is true',
      node: () => createNode('frame', { children: { clipContent: true } }),
      expected: true,
    },
    {
      source: 'clipContent is false',
      node: () => createNode('frame', { children: { clipContent: false } }),
      expected: false,
    },
    {
      source: 'clipContent is undefined',
      node: () => createNode('frame', { children: {} }),
      expected: false,
    },
    {
      source: 'the node has no children component',
      node: () => createNode('rect'),
      expected: false,
    },
  ])('projects clipsChildren as $expected when $source', ({ node, expected }) => {
    expect(
      describeAccessibleNode(node(), { selected: false, editing: false }).clipsChildren,
    ).toBe(expected);
  });
});
