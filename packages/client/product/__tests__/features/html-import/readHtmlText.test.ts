import { expect, it } from 'vitest';
import { readHtmlText } from '@/features/html-import/core/readHtmlText';

const TEXT = 'Zażółć';
/** The same words in windows-1250. */
const CENTRAL = [0x5a, 0x61, 0xbf, 0xf3, 0xb3, 0xe6];
const utf16 = [...TEXT].flatMap((char) => [
  char.charCodeAt(0) & 255,
  char.charCodeAt(0) >> 8,
]);

it.each([
  ['UTF-8 by default', '', TEXT],
  ['a declared encoding', '<meta charset="windows-1250">', CENTRAL],
  [
    'one declared the old way',
    '<meta http-equiv="Content-Type" content="text/html; charset=windows-1250">',
    CENTRAL,
  ],
  ['a byte order mark over what is declared', '', [0xff, 0xfe, ...utf16]],
  ['UTF-8 where the name means nothing', '<meta charset="klingon">', TEXT],
  ['UTF-8 where it cannot be UTF-16', '<meta charset="utf-16">', TEXT],
])('reads %s', async (_name, start, words) => {
  const file = new File(
    [start, typeof words === 'string' ? words : new Uint8Array(words)],
    'page.html',
  );
  expect(await readHtmlText(file)).toBe(start + TEXT);
});
