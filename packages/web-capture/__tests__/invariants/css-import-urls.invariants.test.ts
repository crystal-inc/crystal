import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { extractCssImportUrls } from '../../src/resources/css-import-urls';

const href = fc
  .array(
    fc.constantFrom(
      'a',
      'Z',
      '9',
      '-',
      '_',
      '.',
      '/',
      ' ',
      '(',
      ')',
      '"',
      "'",
      '\\',
      'é',
    ),
    { minLength: 1, maxLength: 30 },
  )
  .map((chars) => chars.join(''));
it.prop([
  href,
  fc.array(
    fc.constantFrom(' ', '\n', '\t', '/**/', '/* @import "ghost.css"; */'),
    { maxLength: 8 },
  ),
  fc.constantFrom('"', "'"),
])(
  'CSS string escape decoding preserves import URLs despite comment noise and later string decoys',
  (value, noise, quote) => {
    const escaped = [...value]
      .map((char) => `\\${char.codePointAt(0)!.toString(16)} `)
      .join('');
    const source = `${noise.join('')}@layer reset,theme;@\\69mport${quote}${escaped}${quote};body{content:'@import "ghost.css";'}@import"late.css";`;
    expect(extractCssImportUrls(source)).toEqual([value]);
  },
);

it.prop([
  fc.array(fc.stringMatching(/^[a-z0-9]{1,8}\.css$/), { maxLength: 20 }),
  fc.integer({ min: 0, max: 12 }),
])(
  'the caller bound preserves the first imports in source order',
  (urls, limit) => {
    const source = urls.map((url) => `@import"${url}";`).join('');
    expect(extractCssImportUrls(source, limit)).toEqual(urls.slice(0, limit));
  },
);
