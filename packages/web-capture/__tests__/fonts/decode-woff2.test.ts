import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodeWoff2 } from '../../src/fonts/decode-woff2';
import {
  fontFixture,
  VARIABLE_TTF_URL,
  withTables,
  WOFF2_URL,
} from './_fontFixtures';

const compress = createRequire(import.meta.url)('wawoff2/compress.js') as (
  bytes: Uint8Array,
) => Promise<Uint8Array>;

const large = fontFixture(WOFF2_URL);
/** A small font, so that a large one decoded after it covers the place it was written to. */
let small: Uint8Array;

beforeAll(async () => {
  const ttf = withTables(fontFixture(VARIABLE_TTF_URL), [
    'OS/2',
    'head',
    'hhea',
    'maxp',
    'name',
  ]);
  small = new Uint8Array(await compress(ttf));
});

describe('decodeWoff2', () => {
  it('gives fonts asked for at the same time their own bytes, in either order', async () => {
    const alone = {
      small: (await decodeWoff2(small)).slice(),
      large: (await decodeWoff2(large)).slice(),
    };
    for (const order of [
      ['small', 'large'],
      ['large', 'small'],
    ] as const) {
      const fonts = await Promise.all(
        order.map((name) => decodeWoff2({ small, large }[name])),
      );
      for (const [index, name] of order.entries())
        expect(Buffer.compare(fonts[index]!, alone[name]), name).toBe(0);
    }
  });

  it('keeps a decoded font as it is while later ones are decoded', async () => {
    const kept = await decodeWoff2(small);
    const before = kept.slice();
    await decodeWoff2(large);
    expect(Buffer.compare(kept, before)).toBe(0);
    // Its own buffer, not a window on the decoder's: a worker can hand it over whole.
    expect(kept.buffer.byteLength).toBe(kept.byteLength);
  });

  it('goes on with the next font after a broken one', async () => {
    const broken = large.slice();
    broken.fill(0xff, 200);
    const [first, second] = await Promise.allSettled([
      decodeWoff2(broken),
      decodeWoff2(small),
    ]);
    expect(first.status).toBe('rejected');
    expect(second.status).toBe('fulfilled');
  });
});
