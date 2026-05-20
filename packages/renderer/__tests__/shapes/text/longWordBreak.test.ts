import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

describe('layoutTextDoc — long-word char-break', () => {
  it('char-breaks a word wider than the line', () => {
    // 'antidisestablishmentarianism' is ~28 chars. At 16px × 0.6 = 9.6px/char,
    // width ≈ 268px. boxWidth=60 forces multi-line char-break.
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'antidisestablishmentarianism' }] },
    ]);
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 60,
      boxHeight: 1000,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines.length).toBeGreaterThan(1);
    const reassembled = layout.lines
      .flatMap((l) => l.runs)
      .map((r) => r.text)
      .join('');
    expect(reassembled).toBe('antidisestablishmentarianism');
    // No hyphen inserted (clean break).
    expect(reassembled.includes('-')).toBe(false);
  });

  it('does not char-break when the word fits the line', () => {
    const fragment = makeFragmentFromSpec([{ type: 'paragraph', runs: [{ text: 'short' }] }]);
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 1000,
      boxHeight: 1000,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines).toHaveLength(1);
    expect(layout.lines[0]!.runs[0]!.text).toBe('short');
  });

  it('keeps oversize word intact when wrapping is disabled', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'antidisestablishmentarianism' }] },
    ]);
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-both',
      boxWidth: 60,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines).toHaveLength(1);
    expect(layout.lines[0]!.runs[0]!.text).toBe('antidisestablishmentarianism');
  });

  it('handles mixed words + oversize word in the same paragraph', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'hi antidisestablishmentarianism bye' }] },
    ]);
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 60,
      boxHeight: 1000,
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines.length).toBeGreaterThan(1);
    // All characters survive across the line break.
    const reassembled = layout.lines
      .flatMap((l) => l.runs)
      .map((r) => r.text)
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    expect(reassembled).toContain('antidisestablishmentarianism');
  });
});
