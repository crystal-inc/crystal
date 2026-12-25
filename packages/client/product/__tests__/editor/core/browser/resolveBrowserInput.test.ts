import { describe, expect, it } from 'vitest';
import { resolveBrowserInput } from '@/features/editor/core/browser/resolveBrowserInput';

describe('resolveBrowserInput', () => {
  it.each([
    ['localhost:5173/app', 'http://localhost:5173/app'],
    ['127.0.0.1:3000', 'http://127.0.0.1:3000/'],
    ['example.com', 'https://example.com/'],
    ['http://example.com/a', 'http://example.com/a'],
    ['crystal design', 'https://www.google.com/search?q=crystal+design'],
    ['crystal', 'https://www.google.com/search?q=crystal'],
    [
      'site:example.com pricing',
      'https://www.google.com/search?q=site%3Aexample.com+pricing',
    ],
  ])('goes from %s to %s', (input, url) => {
    expect(resolveBrowserInput(input)).toBe(url);
  });

  it('goes nowhere from nothing, and refuses other protocols', () => {
    expect(resolveBrowserInput('  ')).toBeNull();
    expect(() => resolveBrowserInput('javascript:alert(1)')).toThrow('HTTP');
    expect(() => resolveBrowserInput('file:///etc/passwd')).toThrow('HTTP');
  });
});
