import { describe, it, expect } from 'vitest';
import { nodeId, type Operation } from '../../src/ir/operation';
import { validateOps, InvalidOpError } from '../../src/ir/validate';

describe('validateOps', () => {
  it('accepts an empty stream', () => {
    expect(() => validateOps([])).not.toThrow();
  });

  it('accepts a well-formed stream', () => {
    const ops: Operation[] = [
      { kind: 'create', ref: nodeId('n1'), nodeKind: 'rect', config: {} },
      { kind: 'set-fills', ref: nodeId('n1'), value: [] },
      { kind: 'remove', ref: nodeId('n1') },
    ];
    expect(() => validateOps(ops)).not.toThrow();
  });

  it('rejects a create op missing nodeKind', () => {
    const bad = { kind: 'create', ref: nodeId('n1'), config: {} } as unknown as Operation;
    expect(() => validateOps([bad])).toThrow(InvalidOpError);
  });

  it('rejects a set-scalar whose value is a non-scalar', () => {
    const bad = { kind: 'set-scalar', ref: nodeId('n1'), prop: 'width', value: {} } as unknown as Operation;
    expect(() => validateOps([bad])).toThrow(InvalidOpError);
  });

  it('rejects a set-fills whose value is not an array', () => {
    const bad = { kind: 'set-fills', ref: nodeId('n1'), value: 'nope' } as unknown as Operation;
    expect(() => validateOps([bad])).toThrow(InvalidOpError);
  });

  it('rejects an unknown op kind', () => {
    const bad = { kind: 'teleport', ref: nodeId('n1') } as unknown as Operation;
    expect(() => validateOps([bad])).toThrow(InvalidOpError);
  });

  it('rejects malformed corner tuples and unknown constraint enum values at runtime', () => {
    const badCorner = { kind: 'set-corner', ref: nodeId('n1'), value: [1, 2] } as unknown as Operation;
    const badConstraint = {
      kind: 'set-constraints',
      ref: nodeId('n1'),
      value: { horizontal: 'sideways', vertical: 'min' },
    } as unknown as Operation;

    expect(() => validateOps([badCorner])).toThrow(InvalidOpError);
    expect(() => validateOps([badConstraint])).toThrow(InvalidOpError);
  });

  it('rejects scalar values whose runtime type does not match the property domain', () => {
    const bad = { kind: 'set-scalar', ref: nodeId('n1'), prop: 'x', value: 'ten' } as unknown as Operation;
    expect(() => validateOps([bad])).toThrow(InvalidOpError);
  });
});
