import { describe, it, expect } from 'vitest';
import { validateName, validateVariablePath } from '../../src/variables/validation';

describe('validateName', () => {
  it('accepts simple name', () => {
    expect(validateName('primary')).toEqual({ ok: true });
  });
  it('accepts dot-path name', () => {
    expect(validateName('color.primary')).toEqual({ ok: true });
  });
  it('accepts hyphens, underscores, digits', () => {
    expect(validateName('color_500')).toEqual({ ok: true });
    expect(validateName('spacing-md')).toEqual({ ok: true });
  });
  it('rejects empty string', () => {
    expect(validateName('').ok).toBe(false);
  });
  it('rejects whitespace-only', () => {
    expect(validateName('   ').ok).toBe(false);
  });
  it('rejects { in name', () => {
    expect(validateName('a{b').ok).toBe(false);
  });
  it('rejects } in name', () => {
    expect(validateName('a}b').ok).toBe(false);
  });
  it('rejects / in name', () => {
    expect(validateName('a/b').ok).toBe(false);
  });
  it('rejects backslash in name', () => {
    expect(validateName('a\\b').ok).toBe(false);
  });
  it.each(['\uD800', '\uD801', '\uDC00', 'prefix\uD800x', 'valid\uDC00'])(
    'rejects malformed UTF-16 without echoing content: %j',
    (name) => {
      expect(validateName(name)).toEqual({
        ok: false,
        reason: 'Name must be well-formed UTF-16',
        code: 'MalformedUtf16',
      });
      expect(validateVariablePath(`group.${name}`)).toEqual({
        ok: false,
        reason: 'Variable path must be well-formed UTF-16',
        code: 'MalformedUtf16',
      });
    },
  );
  it.each(['\0', '\uFFFD', 'e\u0301', '😀', '𝄞'])(
    'accepts valid edge content verbatim: %j',
    (name) => {
      expect(validateName(name)).toEqual({ ok: true });
      expect(validateVariablePath(name)).toEqual({ ok: true });
    },
  );
});
