import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import {
  setPlainTextOnYFragment,
  readPlainText,
  countTextBlocks,
} from '../../../src/nodes/text/plainText';
import { textSchema } from '../../../src/nodes/text/schema';

// Y.XmlFragments must be attached to a Y.Doc to be usable.
function makeFragment(): Y.XmlFragment {
  const ydoc = new Y.Doc();
  return ydoc.get('text-doc', Y.XmlFragment);
}

/** Write N paragraphs (one block each) into a fresh fragment. */
function makeMultiParagraphFragment(paragraphs: string[]): Y.XmlFragment {
  const fragment = makeFragment();
  const blocks = paragraphs.map((t) =>
    textSchema.nodes.paragraph!.create(null, textSchema.text(t)),
  );
  const doc = textSchema.nodes.doc!.create(null, blocks);
  prosemirrorJSONToYXmlFragment(textSchema, doc.toJSON(), fragment);
  return fragment;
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

describe('countTextBlocks', () => {
  it('counts a single paragraph as 1', () => {
    const fragment = makeFragment();
    setPlainTextOnYFragment(fragment, 'hello world');
    expect(countTextBlocks(fragment)).toBe(1);
  });

  it('counts a single paragraph with a literal newline as 1 (NOT a false positive)', () => {
    // This is the load-bearing distinction vs `readPlainText(...).includes('\n')`:
    // setPlainTextOnYFragment stuffs the '\n' INTO one paragraph's run, so the
    // doc still has exactly ONE block — readPlainText would surface the '\n' and
    // the cheap proxy would wrongly report multi-paragraph.
    const fragment = makeFragment();
    setPlainTextOnYFragment(fragment, 'a\nb');
    expect(readPlainText(fragment)).toBe('a\nb'); // proxy would say "multi"
    expect(countTextBlocks(fragment)).toBe(1); // truth: one block
  });

  it('counts two real paragraph blocks as 2', () => {
    const fragment = makeMultiParagraphFragment(['Hello', 'world']);
    expect(countTextBlocks(fragment)).toBe(2);
  });

  it('returns 0 for non-fragment / undefined input (defensive)', () => {
    expect(countTextBlocks(undefined)).toBe(0);
    expect(countTextBlocks(null)).toBe(0);
    expect(countTextBlocks({ not: 'a fragment' })).toBe(0);
  });
});
