import { describe, expect, it } from 'vitest';
import { NODE_TYPES, createNode } from '../../src/nodes';
import { describeAccessibleNode } from '../../src/accessibility';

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
    for (const type of NODE_TYPES) {
      expect(describeAccessibleNode(createNode(type), { selected: false, editing: false }).role)
        .toMatch(/^(group|img)$/);
    }
  });
});
