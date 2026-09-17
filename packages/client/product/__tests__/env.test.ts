import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('configured sign-in URL', () => {
  it.each([
    'not-a-url',
    'javascript:alert(1)',
    'data:text/html,login',
    'http://identity.example/login',
  ])('rejects %s before it can become a sign-in link', async (url) => {
    vi.stubEnv('VITE_AUTH_SIGN_IN_URL', url);
    const reportError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(import('../src/env')).rejects.toThrow(
        'Invalid environment variables',
      );
    } finally {
      reportError.mockRestore();
    }
  });

  it.each([
    'https://identity.example/login',
    'http://localhost:5172/auth/oidc/local/start',
  ])('accepts the configured provider URL %s', async (url) => {
    vi.stubEnv('VITE_AUTH_SIGN_IN_URL', url);
    expect((await import('../src/env')).env.VITE_AUTH_SIGN_IN_URL).toBe(url);
  });
});
