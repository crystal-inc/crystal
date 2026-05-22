import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';

describe('layoutTextDoc — paragraphSpacing', () => {
  it('adds spacing above each paragraph except the first', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', attrs: { paragraphSpacing: 10 }, runs: [{ text: 'A' }] },
      { type: 'paragraph', attrs: { paragraphSpacing: 10 }, runs: [{ text: 'B' }] },
      { type: 'paragraph', attrs: { paragraphSpacing: 10 }, runs: [{ text: 'C' }] },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines).toHaveLength(3);
    // First line has no spacing above.
    expect(layout.lines[0]!.spacingAbove).toBe(0);
    // Subsequent lines have paragraphSpacing above.
    expect(layout.lines[1]!.spacingAbove).toBe(10);
    expect(layout.lines[2]!.spacingAbove).toBe(10);
  });

  it('does not stack on wrapped continuation lines', () => {
    // A single paragraph that wraps — only the first line carries
    // paragraphSpacing-above. Wrapped tails have spacingAbove=0.
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', attrs: { paragraphSpacing: 10 }, runs: [{ text: 'A' }] },
      {
        type: 'paragraph',
        attrs: { paragraphSpacing: 10 },
        runs: [{ text: 'long content needing wrap' }],
      },
    ]);
    const layout = layoutTextDoc(fragment, {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 80,
    });
    // Find lines of the second paragraph.
    const p2Lines = layout.lines.filter((l) => l.paragraphIndex === 1);
    expect(p2Lines.length).toBeGreaterThan(1);
    expect(p2Lines[0]!.spacingAbove).toBe(10);
    for (let i = 1; i < p2Lines.length; i++) {
      expect(p2Lines[i]!.spacingAbove).toBe(0);
    }
  });
});

describe('layoutTextDoc — paragraphIndent', () => {
  it('applies indent to first line of each paragraph', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', attrs: { paragraphIndent: 20 }, runs: [{ text: 'A' }] },
      { type: 'paragraph', attrs: { paragraphIndent: 30 }, runs: [{ text: 'B' }] },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines[0]!.paragraphIndent).toBe(20);
    expect(layout.lines[1]!.paragraphIndent).toBe(30);
  });

  it('applies indent only to first line of a wrapped paragraph', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        attrs: { paragraphIndent: 15 },
        runs: [{ text: 'aaa bbb ccc ddd eee' }],
      },
    ]);
    const layout = layoutTextDoc(fragment, {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 60,
    });
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.lines[0]!.paragraphIndent).toBe(15);
    for (let i = 1; i < layout.lines.length; i++) {
      expect(layout.lines[i]!.paragraphIndent).toBe(0);
    }
  });
});

describe('layoutTextDoc — listSpacing', () => {
  it('adds spacing above each list_item except the first in its list', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'bullet_list',
        items: [
          { attrs: { listSpacing: 8 }, paragraphs: [{ type: 'paragraph', runs: [{ text: 'a' }] }] },
          { attrs: { listSpacing: 8 }, paragraphs: [{ type: 'paragraph', runs: [{ text: 'b' }] }] },
          { attrs: { listSpacing: 8 }, paragraphs: [{ type: 'paragraph', runs: [{ text: 'c' }] }] },
        ],
      },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines).toHaveLength(3);
    expect(layout.lines[0]!.spacingAbove).toBe(0);
    expect(layout.lines[1]!.spacingAbove).toBe(8);
    expect(layout.lines[2]!.spacingAbove).toBe(8);
  });

  it('uses listSpacing (not paragraphSpacing) above list_items', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'bullet_list',
        items: [
          {
            attrs: { listSpacing: 7 },
            paragraphs: [{ type: 'paragraph', attrs: { paragraphSpacing: 99 }, runs: [{ text: 'a' }] }],
          },
          {
            attrs: { listSpacing: 7 },
            paragraphs: [{ type: 'paragraph', attrs: { paragraphSpacing: 99 }, runs: [{ text: 'b' }] }],
          },
        ],
      },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    // Second item's first line: listSpacing wins over the inner paragraph's
    // paragraphSpacing (which would only fire between consecutive paragraphs
    // of the same item).
    expect(layout.lines[1]!.spacingAbove).toBe(7);
  });
});
