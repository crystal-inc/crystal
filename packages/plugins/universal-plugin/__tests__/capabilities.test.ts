import { describe, it, expect } from 'vitest';
import { HOST_IDS } from '../src/host';
import { Unimplemented, Unavailable } from '../src/errors';
import { cap } from '../src/capabilities';

describe('host + capabilities + errors', () => {
  it('lists hosts alphabetically: figma, crystal, penpot', () => {
    expect(HOST_IDS).toEqual(['figma', 'crystal', 'penpot']);
  });

  it('Unimplemented carries capability + host', () => {
    const e = new Unimplemented(cap('booleanOps'), 'crystal');
    expect(e).toBeInstanceOf(Error);
    expect(e.capability).toBe('booleanOps');
    expect(e.host).toBe('crystal');
    expect(e.name).toBe('Unimplemented');
  });

  it('Unavailable carries a reason', () => {
    const e = new Unavailable(
      cap('variables'),
      'penpot',
      'no variables API on host',
    );
    expect(e.reason).toContain('no variables');
    expect(e.name).toBe('Unavailable');
  });
});
