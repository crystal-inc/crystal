import { describe, expect, it } from 'vitest';
import { markdownImageReferences } from '@/shared/markdown/markdownImageReferences';

describe('Markdown image placement references', () => {
  it.each([
    '![Open](artifact:ui:one)',
    '![Open](<artifact:ui:one>)',
    '![Open][card]\n\n[card]: artifact:ui:one',
  ])('recognizes actual image syntax: %s', (text) => {
    expect(markdownImageReferences(text)).toMatchObject([
      { reference: 'artifact:ui:one', offset: 0 },
    ]);
  });

  it.each([
    '`![Open](artifact:ui:one)`',
    '```md\n![Open](artifact:ui:one)\n```',
    '\\![Open](artifact:ui:one)',
    '[Open](artifact:ui:one)',
    '![Open](artifact:ui:one',
    '[^unused]: text ![Open](artifact:ui:one)',
    'https://example.com/![Open](artifact:ui:one)',
  ])(
    'does not mistake prose, code or incomplete syntax for placement: %s',
    (text) => {
      expect(markdownImageReferences(text)).toEqual([]);
    },
  );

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
