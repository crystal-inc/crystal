import { describe, it, expect } from 'vitest';
import { parseSource } from '../../../src/variables/source/parseSource';

describe('parseSource — dispatch', () => {
  it('detects pure reference syntax', () => {
    expect(parseSource('{space.base}', 'dimension')).toEqual({
      kind: 'reference', path: 'space.base',
    });
  });

  it('detects expression with operator', () => {
    const r = parseSource('{a} * 2', 'dimension');
    expect(r.kind).toBe('expression');
  });

  it('detects literal (no braces)', () => {
    const r = parseSource('16px', 'dimension');
    expect(r.kind).toBe('literal');
  });

  it('returns invalid for malformed reference', () => {
    expect(parseSource('{unclosed', 'dimension').kind).toBe('invalid');
  });
});
