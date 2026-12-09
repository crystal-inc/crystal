import { describe, it, expect } from 'vitest';
import {
  validateName,
  validateTokenPath,
  validateTokenValue,
} from '../../src/tokens/validation';

describe('validateName', () => {
  it('admits simple and dotted names with hyphens, underscores and digits', () => {
    for (const name of [
      'primary',
      'color.primary',
      'color_500',
      'spacing-md',
    ]) {
      expect(validateName(name), name).toEqual({ ok: true });
    }
  });

  it('rejects empty names including whitespace-only names', () => {
    for (const name of ['', '   ']) {
      expect(validateName(name), JSON.stringify(name)).toEqual({
        ok: false,
        reason: 'Name cannot be empty',
      });
    }
  });

  it('rejects each forbidden authoring delimiter', () => {
    for (const name of ['a{b', 'a}b', 'a/b', 'a\\b']) {
      expect(validateName(name), name).toEqual({
        ok: false,
        reason: 'Name cannot contain { } / or \\',
      });
    }
  });

  it.each(['\uD800', '\uD801', '\uDC00', 'prefix\uD800x', 'valid\uDC00'])(
    'rejects malformed UTF-16 without echoing content: %j',
    (name) => {
      expect(validateName(name)).toEqual({
        ok: false,
        reason: 'Name must be well-formed UTF-16',
        code: 'MalformedUtf16',
      });
      expect(validateTokenPath(`group.${name}`)).toEqual({
        ok: false,
        reason: 'Token path must be well-formed UTF-16',
        code: 'MalformedUtf16',
      });
    },
  );

  it.each(['\0', '\uFFFD', 'e\u0301', '😀', '𝄞'])(
    'accepts valid edge content verbatim: %j',
    (name) => {
      expect(validateName(name)).toEqual({ ok: true });
      expect(validateTokenPath(name)).toEqual({ ok: true });
    },
  );
});

describe('validateTokenValue', () => {
  it('requires an authored string in the sizing token envelope', () => {
    expect(
      validateTokenValue('sizing', { type: 'sizing', source: '1.5rem' }),
    ).toEqual({ ok: true });
    expect(
      validateTokenValue('sizing', { type: 'sizing', source: 24 }),
    ).toEqual({
      ok: false,
      reason: 'Primitive token must have a source string',
    });
  });
});
