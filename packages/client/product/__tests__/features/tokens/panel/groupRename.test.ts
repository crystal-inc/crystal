import { describe, expect, it } from 'vitest';
import { validateGroupRename } from '@/features/tokens/panel/domain/groupRename';

const PATHS = ['brand.primary', 'brand.secondary', 'tone.x', 'toner'];

describe('validateGroupRename', () => {
  it('refuses an empty name', () => {
    expect(validateGroupRename('brand', '  ', PATHS)).toEqual({
      ok: false,
      error: 'Name cannot be empty',
    });
  });

  it('accepts the same name as a no-op', () => {
    expect(validateGroupRename('brand', 'brand', PATHS)).toEqual({
      ok: true,
      value: 'brand',
    });
  });

  it('refuses a name another group already uses', () => {
    expect(validateGroupRename('brand', 'tone', PATHS)).toEqual({
      ok: false,
      error: 'Tokens already exist under "tone"',
    });
  });

  it('does not confuse a prefix-sharing sibling with a collision', () => {
    expect(validateGroupRename('brand', 'ton', PATHS)).toEqual({
      ok: true,
      value: 'ton',
    });
  });
});
