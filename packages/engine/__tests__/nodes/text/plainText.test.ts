import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { setPlainTextOnYFragment, readPlainText } from '../../../src/nodes/text/plainText';

// Y.XmlFragments must be attached to a Y.Doc to be usable.
function makeFragment(): Y.XmlFragment {
  const ydoc = new Y.Doc();
  return ydoc.get('text-doc', Y.XmlFragment);
}

describe('plainText', () => {
  it('round-trips a simple string through set + read', () => {
    const fragment = makeFragment();
    setPlainTextOnYFragment(fragment, 'hello world');
    expect(readPlainText(fragment)).toBe('hello world');
  });

  it('produces a valid empty paragraph for the empty string (no throw) and reads back as ""', () => {
    const fragment = makeFragment();
    // PM rejects empty text leaves, so the helper must seed an empty paragraph
    // rather than an empty text node.
    expect(() => setPlainTextOnYFragment(fragment, '')).not.toThrow();
    expect(readPlainText(fragment)).toBe('');
  });

  it('replaces existing content (does not append) on a subsequent set', () => {
    const fragment = makeFragment();
    setPlainTextOnYFragment(fragment, 'first');
    setPlainTextOnYFragment(fragment, 'second');
    expect(readPlainText(fragment)).toBe('second');
  });

  it('round-trips multiline text, joining block boundaries with newlines', () => {
    const fragment = makeFragment();
    setPlainTextOnYFragment(fragment, 'a\nb');
    expect(readPlainText(fragment)).toBe('a\nb');
  });

  it('returns "" for undefined input (defensive)', () => {
    expect(readPlainText(undefined)).toBe('');
  });

  it('returns "" for a non-fragment input (defensive)', () => {
    expect(readPlainText({ not: 'a fragment' })).toBe('');
    expect(readPlainText('plain string')).toBe('');
    expect(readPlainText(null)).toBe('');
  });
});
