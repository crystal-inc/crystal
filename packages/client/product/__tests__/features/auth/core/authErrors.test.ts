import { describe, expect, it } from 'vitest';
import {
  mapAuthError,
  MIN_PASSWORD_LENGTH,
} from '@/features/auth/core/authErrors';

describe('mapAuthError', () => {
  it('maps each server code to its own kind', () => {
    expect(
      Object.fromEntries(
        [
          'AUTH_INVALID_CREDENTIALS',
          'AUTH_EMAIL_NOT_VERIFIED',
          'AUTH_TOO_MANY_ATTEMPTS',
          'AUTH_PASSWORD_TOO_SHORT',
          'AUTH_EMAIL_INVALID',
          'AUTH_DISPLAY_NAME_INVALID',
          'AUTH_EMAIL_LINK_INVALID',
          'AUTH_REQUEST_FORBIDDEN',
        ].map((code) => [code, mapAuthError(code).kind]),
      ),
    ).toEqual({
      AUTH_INVALID_CREDENTIALS: 'invalid-credentials',
      AUTH_EMAIL_NOT_VERIFIED: 'email-not-verified',
      AUTH_TOO_MANY_ATTEMPTS: 'too-many-attempts',
      AUTH_PASSWORD_TOO_SHORT: 'password-length',
      AUTH_EMAIL_INVALID: 'email-invalid',
      AUTH_DISPLAY_NAME_INVALID: 'display-name-invalid',
      AUTH_EMAIL_LINK_INVALID: 'link-invalid',
      AUTH_REQUEST_FORBIDDEN: 'request-forbidden',
    });
  });

  it('never says which half of email-or-password was wrong', () => {
    const view = mapAuthError('AUTH_INVALID_CREDENTIALS');

    expect(view.message).toBe(
      'That email and password do not match an account.',
    );
    expect(view.message).not.toMatch(
      /no account|not found|wrong password|unknown/i,
    );
    expect(view.canResendVerification).toBe(false);
  });

  it('offers a new link only where one can help', () => {
    expect(mapAuthError('AUTH_EMAIL_NOT_VERIFIED').canResendVerification).toBe(
      true,
    );
    expect(mapAuthError('AUTH_EMAIL_LINK_INVALID').canResendVerification).toBe(
      true,
    );
    expect(mapAuthError('AUTH_TOO_MANY_ATTEMPTS').canResendVerification).toBe(
      false,
    );
  });

  it('tells the reader how long a password must be', () => {
    expect(mapAuthError('AUTH_PASSWORD_TOO_SHORT').message).toContain(
      String(MIN_PASSWORD_LENGTH),
    );
  });

  it.each([undefined, 'AUTH_NETWORK_UNAVAILABLE'])(
    'falls back to the general message for %s',
    (code) => {
      expect(mapAuthError(code)).toEqual({
        kind: 'unknown',
        message: 'Something went wrong. Try again.',
        canResendVerification: false,
      });
    },
  );
});
