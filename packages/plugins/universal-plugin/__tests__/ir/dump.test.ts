import { describe, it, expect } from 'vitest';
import { nodeId, type Operation } from '../../src/ir/operation';
import { solid } from '../../src/paint';
import { dumpOps } from '../../src/ir/dump';

const ops: Operation[] = [
  {
    kind: 'create',
    ref: nodeId('n1'),
    nodeKind: 'rect',
    config: { x: 10, width: 200 },
  },
  { kind: 'set-fills', ref: nodeId('n1'), value: [solid('#f00')] },
];

describe('dumpOps', () => {
  it('emits one line per op', () => {
    const out = dumpOps(ops);
    expect(out.split('\n')).toHaveLength(ops.length);
  });

  it('each line names its kind and ref', () => {
    const [createLine, fillsLine] = dumpOps(ops).split('\n');
    expect(createLine).toContain('create');
    expect(createLine).toContain('n1');
    expect(fillsLine).toContain('set-fills');
    expect(fillsLine).toContain('n1');
  });

  it('the create line summarizes its config keys', () => {
    const createLine = dumpOps(ops).split('\n')[0]!;
    expect(createLine).toContain('rect');
    expect(createLine).toContain('x');
    expect(createLine).toContain('width');
  });

  it('the set-fills line summarizes the paint count', () => {
    const fillsLine = dumpOps(ops).split('\n')[1]!;
    expect(fillsLine).toContain('1');
  });

  it('is deterministic across calls', () => {
    expect(dumpOps(ops)).toBe(dumpOps(ops));
  });
});
