import { describe, it, expect, vi } from 'vitest';

// NodeSyncRenderer imports `Container` from pixi.js at module load; stub it.
vi.mock('pixi.js', () => ({ Container: class {} }));

import { isBooleanOperand, booleanParentsToRedraw } from '../../src/rendering/NodeSyncRenderer';
import type { BaseNode } from '@repo/engine/nodes';

function booleanNode(id: string): BaseNode {
  return {
    id,
    type: 'boolean_operation',
    name: 'Boolean',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: false },
      booleanOperation: { op: 'union' },
    },
  } as BaseNode;
}

function frameNode(id: string): BaseNode {
  return {
    id,
    type: 'frame',
    name: 'frame',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: true },
    },
  } as BaseNode;
}

function rectNode(id: string, parentId: string | null): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'rect',
    parentId,
    components: {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  } as BaseNode;
}

function lookup(nodes: BaseNode[]): (id: string) => BaseNode | undefined {
  const map = new Map(nodes.map((n) => [n.id, n]));
  return (id) => map.get(id);
}

describe('isBooleanOperand', () => {
  it('returns false for a null parent (root node)', () => {
    expect(isBooleanOperand(null, lookup([]))).toBe(false);
  });

  it('returns false when the parent is a plain frame', () => {
    const getNode = lookup([frameNode('f1'), rectNode('r1', 'f1')]);
    expect(isBooleanOperand('f1', getNode)).toBe(false);
  });

  it('returns true when the parent has a booleanOperation component', () => {
    const getNode = lookup([booleanNode('b1'), rectNode('r1', 'b1')]);
    expect(isBooleanOperand('b1', getNode)).toBe(true);
  });

  it('returns false when the parent id resolves to nothing', () => {
    expect(isBooleanOperand('missing', lookup([]))).toBe(false);
  });
});

describe('booleanParentsToRedraw', () => {
  it('returns boolean parents of dirty operand ids', () => {
    const getNode = lookup([
      booleanNode('b1'),
      rectNode('r1', 'b1'),
      rectNode('r2', 'b1'),
    ]);
    const result = booleanParentsToRedraw(['r1'], getNode);
    expect([...result]).toEqual(['b1']);
  });

  it('dedupes when multiple operands of the same boolean parent are dirty', () => {
    const getNode = lookup([
      booleanNode('b1'),
      rectNode('r1', 'b1'),
      rectNode('r2', 'b1'),
    ]);
    const result = booleanParentsToRedraw(['r1', 'r2'], getNode);
    expect([...result]).toEqual(['b1']);
  });

  it('ignores dirty ids whose parent is not a boolean operation', () => {
    const getNode = lookup([frameNode('f1'), rectNode('r1', 'f1')]);
    const result = booleanParentsToRedraw(['r1'], getNode);
    expect(result.size).toBe(0);
  });

  it('ignores the boolean node itself appearing in the dirty set', () => {
    const getNode = lookup([booleanNode('b1'), rectNode('r1', 'b1')]);
    // b1's parent is null → not an operand; only r1 contributes b1.
    const result = booleanParentsToRedraw(['b1', 'r1'], getNode);
    expect([...result]).toEqual(['b1']);
  });
});
