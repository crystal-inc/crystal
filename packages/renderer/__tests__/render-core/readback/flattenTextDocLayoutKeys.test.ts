import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TEXT_LAYOUT_FORMAT_KEYS } from '@repo/engine/nodes';

/** Read by flattenTextDoc but carried to paint only (ink, colour, decoration). */
const PAINT_ONLY_KEYS = new Set([
  'textDecoration',
  'textDecorationStyle',
  'textDecorationColor',
  'textDecorationThickness',
  'textDecorationOffset',
]);

const SOURCE = readFileSync(
  join(__dirname, '../../../src/render-core/readback/flattenTextDoc.ts'),
  'utf8',
);

/** Every mark type (`case 'x'`) and block attribute (`attrs.x`) the flattener reads. */
function keysReadByFlattenTextDoc(): Set<string> {
  const keys = new Set<string>();
  for (const [, key] of SOURCE.matchAll(/case '([A-Za-z]+)'/g)) keys.add(key!);
  for (const [, key] of SOURCE.matchAll(/attrs\??\.([A-Za-z]+)/g))
    if (key !== 'value') keys.add(key!);
  // The font tuple marks are read through the engine's one resolver.
  if (SOURCE.includes('resolveLeafFontTuple('))
    for (const key of ['fontFamily', 'fontWeight', 'fontStyle']) keys.add(key);
  return keys;
}

describe('text layout format table', () => {
  it('classifies every format key flattenTextDoc reads as layout or paint', () => {
    const read = keysReadByFlattenTextDoc();
    expect(read.size).toBeGreaterThan(10);
    const unclassified = [...read].filter(
      (key) => !TEXT_LAYOUT_FORMAT_KEYS.has(key) && !PAINT_ONLY_KEYS.has(key),
    );
    expect(unclassified).toEqual([]);
  });

  it('lists only keys the layout input actually reads', () => {
    const read = keysReadByFlattenTextDoc();
    expect(
      [...TEXT_LAYOUT_FORMAT_KEYS].filter((key) => !read.has(key)),
    ).toEqual([]);
  });
});
