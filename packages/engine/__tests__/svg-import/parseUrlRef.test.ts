import { describe, it, expect } from 'vitest';
import { parseUrlRef } from '../../src/svg-import/parseUrlRef';

describe('parseUrlRef', () => {
  it('extracts id from `url(#foo)`', () => {
    expect(parseUrlRef('url(#foo)')).toBe('foo');
  });

  it('handles missing leading `#`', () => {
    expect(parseUrlRef('url(foo)')).toBe('foo');
  });

  it('strips quotes around the id', () => {
    expect(parseUrlRef('url("#foo")')).toBe('foo');
    expect(parseUrlRef("url('#foo')")).toBe('foo');
  });

  it('trims outer whitespace', () => {
    expect(parseUrlRef('  url(#foo)  ')).toBe('foo');
  });

  it('returns null for non-url values', () => {
    expect(parseUrlRef('red')).toBeNull();
    expect(parseUrlRef('none')).toBeNull();
    expect(parseUrlRef('')).toBeNull();
    expect(parseUrlRef(undefined)).toBeNull();
  });

  it('tolerates a missing closing paren', () => {
    expect(parseUrlRef('url(#foo')).toBe('foo');
  });

  it('returns null for empty id', () => {
    expect(parseUrlRef('url(#)')).toBeNull();
    expect(parseUrlRef('url()')).toBeNull();
  });
});
