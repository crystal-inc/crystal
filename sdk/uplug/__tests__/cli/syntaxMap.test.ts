import { describe, it, expect } from 'vitest';
import { SYNTAX_TO_METHOD } from '../../src/cli/syntaxMap';
import { COMPAT_REGISTRY } from '../../src/registry';

describe('SYNTAX_TO_METHOD (SSOT)', () => {
  it('every SYNTAX_TO_METHOD value is a real registry method (SSOT)', () => {
    const known = new Set(COMPAT_REGISTRY.map((e) => e.method));
    for (const v of Object.values(SYNTAX_TO_METHOD)) expect(known.has(v)).toBe(true);
  });
});
