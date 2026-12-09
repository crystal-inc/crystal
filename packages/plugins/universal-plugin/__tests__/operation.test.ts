import { describe, it, expect } from 'vitest';
import {
  nodeId,
  type NodeKind,
  type NodeSnapshot,
  type Operation,
} from '../src/ir/operation';
import { solid } from '../src/paint';
import { stroke } from '../src/stroke';

describe('operation model', () => {
  it('a create op carries its resolved config (self-contained stream)', () => {
    const op: Operation = {
      kind: 'create',
      ref: nodeId('n1'),
      nodeKind: 'rect',
      config: { x: 10, name: 'R' },
    };
    expect(op.kind).toBe('create');
    if (op.kind !== 'create') throw new Error('narrowing');
    expect(op.nodeKind).toBe('rect');
    expect(op.config).toMatchObject({ x: 10, name: 'R' });
  });

  it('the typed set-op stream discriminates by kind', () => {
    const ops: Operation[] = [
      { kind: 'set-scalar', ref: nodeId('n1'), prop: 'width', value: 200 },
      { kind: 'set-fills', ref: nodeId('n1'), value: [solid('#f00')] },
      {
        kind: 'set-strokes',
        ref: nodeId('n1'),
        value: [stroke({ color: '#000', width: 1 })],
      },
      { kind: 'set-corner', ref: nodeId('n1'), value: [1, 2, 3, 4] },
      { kind: 'remove', ref: nodeId('n1') },
    ];
    expect(ops).toHaveLength(5);
    const fills = ops[1]!;
    if (fills.kind === 'set-fills')
      expect(fills.value[0]).toMatchObject({ type: 'solid', color: '#f00' });
    const corner = ops[3]!;
    if (corner.kind === 'set-corner')
      expect(corner.value).toEqual([1, 2, 3, 4]);
  });

  it('NodeSnapshot exposes the readable common shape', () => {
    const s: NodeSnapshot = {
      id: nodeId('n'),
      kind: 'frame',
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      rotation: 0,
      name: 'F',
      opacity: 1,
      visible: true,
      locked: false,
    };
    expect(s.kind).toBe('frame');
    expect(s.locked).toBe(false);
  });

  it('NodeKind covers the createable set', () => {
    const kinds: NodeKind[] = ['rect', 'ellipse', 'frame', 'text', 'line'];
    expect(kinds).toContain('line');
    expect(kinds).toHaveLength(5);
  });
});
