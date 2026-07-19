import { describe, expect, it } from 'vitest';

import { VARIABLE_SCOPES_BY_TYPE } from '@repo/engine/variables';
import { SCOPES_BY_TYPE } from '@/features/variables/shared/constants/scopes';

describe('variable scope UI projection', () => {
  it('derives every selectable value from the immutable engine registry', () => {
    expect(Object.isFrozen(SCOPES_BY_TYPE)).toBe(true);
    for (const [type, canonicalScopes] of Object.entries(VARIABLE_SCOPES_BY_TYPE)) {
      const options = SCOPES_BY_TYPE[type as keyof typeof SCOPES_BY_TYPE]!;
      expect(options.map(({ value }) => value)).toEqual(canonicalScopes);
      expect(Object.isFrozen(options)).toBe(true);
      expect(options.every(Object.isFrozen)).toBe(true);
      expect(() => (options as unknown as unknown[]).push({})).toThrow();
    }
  });
});
