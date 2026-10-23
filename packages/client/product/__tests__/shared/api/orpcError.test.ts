import { describe, expect, it } from 'vitest';
import { ORPCError } from '@orpc/client';
import { orpcErrorCode, resolveOrpcErrorMessage } from '@/shared/api/orpcError';

const MESSAGES = { KNOWN_CODE: 'A friendly message.' } as const;

describe('orpcErrorCode', () => {
  it('returns the code of an ORPCError', () => {
    expect(orpcErrorCode(new ORPCError('KNOWN_CODE'))).toBe('KNOWN_CODE');
  });

  it('returns undefined for a non-oRPC error or non-error throw', () => {
    expect(orpcErrorCode(new Error('boom'))).toBeUndefined();
    expect(orpcErrorCode('nope')).toBeUndefined();
    expect(orpcErrorCode(undefined)).toBeUndefined();
  });
});

describe('resolveOrpcErrorMessage', () => {
  it.each(['toString', 'constructor', '__proto__'])(
    'falls back for inherited property code %s',
    (code) => {
      expect(
        resolveOrpcErrorMessage(new ORPCError(code), MESSAGES, 'fallback'),
      ).toBe('fallback');
    },
  );
  it('maps a known code to its message', () => {
    expect(
      resolveOrpcErrorMessage(
        new ORPCError('KNOWN_CODE'),
        MESSAGES,
        'fallback',
      ),
    ).toBe('A friendly message.');
  });

  it('falls back for an unknown code', () => {
    expect(
      resolveOrpcErrorMessage(new ORPCError('OTHER'), MESSAGES, 'fallback'),
    ).toBe('fallback');
  });

  it('falls back for a network / non-oRPC throw', () => {
    expect(
      resolveOrpcErrorMessage(new Error('network down'), MESSAGES, 'fallback'),
    ).toBe('fallback');
  });
});
