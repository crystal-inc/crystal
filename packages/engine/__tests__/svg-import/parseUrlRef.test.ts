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

  it('ignores SVG fallback colour after the url ref', () => {
    // `fill="url(#g) red"` is SVG-spec fallback syntax — extract only the
    // url contents, drop the trailing `red`. Without this guard the id
    // would become "g) red" and the defs lookup would silently miss.
    expect(parseUrlRef('url(#g) red')).toBe('g');
    expect(parseUrlRef('url(#grad) #ff0000')).toBe('grad');
    expect(parseUrlRef('url("#grad") rgba(0,0,0,0.5)')).toBe('grad');
  });
});
