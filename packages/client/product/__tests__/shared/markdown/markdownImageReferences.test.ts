import { describe, expect, it } from 'vitest';
import { markdownImageReferences } from '@/shared/markdown/markdownImageReferences';

describe('Markdown image placement references', () => {
  it('recognizes Markdown image syntax with direct and reference targets', () => {
    const images = [
      '![Open](artifact:ui:one)',
      '![Open](<artifact:ui:one>)',
      '![Open][card]\n\n[card]: artifact:ui:one',
    ];

    for (const text of images) {
      expect.soft(markdownImageReferences(text), text).toMatchObject([
        { reference: 'artifact:ui:one', offset: 0 },
      ]);
    }
  });

  it('ignores prose, code, and incomplete image syntax', () => {
    const textSamples = [
      '`![Open](artifact:ui:one)`',
      '```md\n![Open](artifact:ui:one)\n```',
      '\\![Open](artifact:ui:one)',
      '[Open](artifact:ui:one)',
      '![Open](artifact:ui:one',
      '[^unused]: text ![Open](artifact:ui:one)',
      'https://example.com/![Open](artifact:ui:one)',
    ];

    for (const text of textSamples) {
      expect.soft(markdownImageReferences(text), text).toEqual([]);
    }
  });

  it('keeps distinct source offsets for repeated and nested images', () => {
    const text = '🙂 ![One](artifact:ui:one)\n\n> ![Two](artifact:ui:one)';
    expect(markdownImageReferences(text)).toEqual([
      { reference: 'artifact:ui:one', offset: text.indexOf('![One]') },
      { reference: 'artifact:ui:one', offset: text.indexOf('![Two]') },
    ]);
  });
});

it('finds images inside referenced footnotes using their original source positions', () => {
  const text = 'Details[^card].\n\n[^card]: text ![Open](artifact:ui:one)';
  expect(markdownImageReferences(text)).toEqual([
    { reference: 'artifact:ui:one', offset: text.indexOf('![Open]') },
  ]);
});
