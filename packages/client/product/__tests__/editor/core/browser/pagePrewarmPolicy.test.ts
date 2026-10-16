import { describe, expect, it } from 'vitest';
import { pagePrewarmAllowed } from '@/features/editor/core/browser/pagePrewarmPolicy';

describe('pagePrewarmAllowed', () => {
  it.each([
    'https://crystal.design/',
    'http://example.com/pricing?plan=pro#faq',
    'https://8.8.8.8/',
    'https://[2606:4700::1111]/',
    'https://ex.com/?keyword=shoes&zipcode=10001&q=api',
    'https://ex.com/#section',
  ])('allows a public page: %s', (url) => {
    expect(pagePrewarmAllowed(url)).toBe(true);
  });

  it.each([
    ['not http(s)', 'file:///Users/me/page.html'],
    ['not http(s)', 'about:blank'],
    ['not an address', 'not a url'],
    ['localhost', 'http://localhost:5173/'],
    ['a .localhost name', 'http://app.localhost/'],
    ['a .local name', 'http://printer.local/'],
    ['loopback', 'http://127.0.0.1:8080/'],
    ['loopback, spelled as a number', 'http://2130706433/'],
    ['private 10/8', 'http://10.0.0.5/'],
    ['private 172.16/12', 'http://172.20.1.1/'],
    ['private 192.168/16', 'http://192.168.1.1/'],
    ['link-local', 'http://169.254.169.254/latest/meta-data'],
    ['carrier-grade NAT', 'http://100.64.0.1/'],
    ['unspecified', 'http://0.0.0.0/'],
    ['IPv6 loopback', 'http://[::1]/'],
    ['IPv6 unique local', 'http://[fd12:3456::1]/'],
    ['IPv6 link-local', 'http://[fe80::1]/'],
    ['IPv4-mapped private', 'http://[::ffff:192.168.0.1]/'],
  ])('refuses %s: %s', (_why, url) => {
    expect(pagePrewarmAllowed(url)).toBe(false);
  });

  it.each([
    'token',
    'code',
    'sig',
    'signature',
    'otp',
    'key',
    'auth',
    'session',
    'reset',
    'magic',
    'invite',
    'access_token',
    'apiKey',
    'session-id',
    'X-Amz-Signature',
    'AUTH',
  ])('refuses a page whose address carries %s', (name) => {
    expect(pagePrewarmAllowed(`https://ex.com/page?${name}=abc`)).toBe(false);
    expect(pagePrewarmAllowed(`https://ex.com/callback#${name}=abc`)).toBe(
      false,
    );
  });
});
