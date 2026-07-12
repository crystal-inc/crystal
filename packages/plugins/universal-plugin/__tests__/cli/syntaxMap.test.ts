import { describe, it, expect } from 'vitest';
import { SYNTAX_TO_METHOD } from '../../src/cli/syntaxMap';
import { CAPABILITIES } from '../../src/capabilities/descriptor';

describe('SYNTAX_TO_METHOD (SSOT)', () => {
  it('every SYNTAX_TO_METHOD value is a real capability method (SSOT)', () => {
    const known = new Set(CAPABILITIES.map((c) => c.method));
    for (const v of Object.values(SYNTAX_TO_METHOD)) expect(known.has(v)).toBe(true);
  });
});
