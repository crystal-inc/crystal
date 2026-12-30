import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CaptureLimitError } from '../../src/capture-host';
import {
  createFontNormalizer,
  type FontWasmLoaders,
} from '../../src/fonts/font-normalizer';
import { createNodeFontWasmLoaders } from '../../src/fonts/node-font-loaders';
import { readVariationAxes } from '@repo/shared';
import {
  fontFixture,
  table,
  VARIABLE_TTF_URL,
  WOFF2_URL,
} from './_fontFixtures';

const loaders = createNodeFontWasmLoaders();
const normalize = createFontNormalizer(loaders);
const woff2 = fontFixture(WOFF2_URL);
/** Inter's variable TTF: the same face the WOFF2 fixture encodes, with `opsz` and `wght` axes. */
const ttf = fontFixture(VARIABLE_TTF_URL);
const BUDGET = 5_000_000;

describe('font normalizer (node)', () => {
  it('decodes WOFF2 to a valid TTF with the same family, metrics and glyph mapping', async () => {
    const out = await normalize(woff2, {
      family: 'Inter',
      variations: {},
      maxBytes: BUDGET,
    });
    expect(out?.format).toBe('ttf');
    expect(out?.family).toBe('Inter');
    expect(Array.from(out!.bytes.slice(0, 4))).toEqual([0, 1, 0, 0]);
    expect(table(out!.bytes, 'hmtx')).toEqual(table(ttf, 'hmtx'));
    expect(table(out!.bytes, 'cmap')).toEqual(table(ttf, 'cmap'));
    expect(table(out!.bytes, 'head').slice(18, 20)).toEqual(
      table(ttf, 'head').slice(18, 20),
    );
  });

  it('preserves a renderer-ready TrueType font byte-for-byte', async () => {
    const out = await normalize(ttf, {
      family: 'Inter',
      variations: {},
      maxBytes: BUDGET,
    });
    expect(out?.bytes).toEqual(ttf);
  });

  it('returns null for corrupt bytes and unsupported WOFF1 containers', async () => {
    await expect(
      normalize(new Uint8Array([1, 2, 3, 4, 5]), {
        family: 'X',
        variations: {},
        maxBytes: BUDGET,
      }),
    ).resolves.toBeNull();

    const woff1 = new Uint8Array(64);
    new DataView(woff1.buffer).setUint32(0, 0x774f4646); // 'wOFF'
    await expect(
      normalize(woff1, { family: 'X', variations: {}, maxBytes: BUDGET }),
    ).resolves.toBeNull();
  });

  it('throws CaptureLimitError for fonts over the byte cap', async () => {
    await expect(
      normalize(woff2, { family: 'Inter', variations: {}, maxBytes: 10 }),
    ).rejects.toBeInstanceOf(CaptureLimitError);
  });

  it('throws CaptureLimitError when the decoded font exceeds the cap', async () => {
    // The WOFF2 itself fits; the TTF it advertises does not.
    await expect(
      normalize(woff2, {
        family: 'Inter',
        variations: {},
        maxBytes: woff2.byteLength,
      }),
    ).rejects.toBeInstanceOf(CaptureLimitError);
  });

  it('throws CaptureLimitError when an instance exceeds the cap', async () => {
    const bloated = createFontNormalizer({
      ...loaders,
      instanceAxes: async () => new Uint8Array(ttf.byteLength + 1),
    });
    await expect(
      bloated(ttf, {
        family: 'Inter',
        variations: { opsz: 32 },
        maxBytes: ttf.byteLength,
      }),
    ).rejects.toBeInstanceOf(CaptureLimitError);
  });

  it('throws CaptureLimitError for a declared decompression bomb before entering the decoder', async () => {
    const bomb = new Uint8Array(48);
    const header = new DataView(bomb.buffer);
    header.setUint32(0, 0x774f4632); // 'wOF2'
    header.setUint32(8, 48);
    header.setUint32(16, 10_000_000);
    const decompressWoff2 = vi.fn<FontWasmLoaders['decompressWoff2']>();
    const guarded = createFontNormalizer({ ...loaders, decompressWoff2 });
    await expect(
      guarded(bomb, { family: 'X', variations: {}, maxBytes: BUDGET }),
    ).rejects.toBeInstanceOf(CaptureLimitError);
    expect(decompressWoff2).not.toHaveBeenCalled();
  });

  it('pins optical size, keeps the weight axis and full coverage, and renames the family', async () => {
    expect(readVariationAxes(ttf).opsz).toMatchObject({ min: 14, max: 32 });
    const out = await normalize(ttf, {
      family: 'Inter',
      variations: { opsz: 32, wght: 650 },
      maxBytes: BUDGET,
    });
    expect(out?.family).toBe('Inter [opsz 32]');
    expect(out?.format).toBe('ttf');
    expect(readVariationAxes(out!.bytes).opsz).toBeUndefined();
    expect(readVariationAxes(out!.bytes).wght).toEqual(
      readVariationAxes(ttf).wght,
    );
    const hb = await import('harfbuzzjs');
    const original = new hb.Face(new hb.Blob(Uint8Array.from(ttf).buffer), 0);
    const instanced = new hb.Face(
      new hb.Blob(Uint8Array.from(out!.bytes).buffer),
      0,
    );
    expect(instanced.collectUnicodes()).toEqual(original.collectUnicodes());
    expect(out!.bytes).not.toEqual(ttf);
  });

  it('clamps a pinned coordinate into the font range', async () => {
    const out = await normalize(ttf, {
      family: 'Inter',
      variations: { opsz: 99 },
      maxBytes: BUDGET,
    });
    expect(out?.family).toBe('Inter [opsz 32]');
  });

  it('pins a WOFF2 source after decoding it', async () => {
    const fromWoff2 = await normalize(woff2, {
      family: 'Inter',
      variations: { opsz: 20 },
      maxBytes: BUDGET,
    });
    expect(fromWoff2?.family).toBe('Inter [opsz 20]');
    expect(readVariationAxes(fromWoff2!.bytes).opsz).toBeUndefined();
    expect(readVariationAxes(fromWoff2!.bytes).wght).toEqual(
      readVariationAxes(ttf).wght,
    );
  });

  it("caps the worker's copy-out at the caller's maxBytes", async () => {
    const pins = { opsz: 32 };
    const instance = await loaders.instanceAxes(ttf, pins, BUDGET);
    await expect(
      loaders.instanceAxes(ttf, pins, instance.byteLength),
    ).resolves.toEqual(instance);
    await expect(
      loaders.instanceAxes(ttf, pins, instance.byteLength - 1),
    ).rejects.toBeInstanceOf(CaptureLimitError);
  });

  it('passes the request maxBytes to the loader as the instance cap', async () => {
    const instanceAxes = vi.fn<FontWasmLoaders['instanceAxes']>(
      async () => ttf,
    );
    await createFontNormalizer({ ...loaders, instanceAxes })(ttf, {
      family: 'Inter',
      variations: { opsz: 32 },
      maxBytes: 900_000,
    });
    expect(instanceAxes).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      { opsz: 32 },
      900_000,
    );
  });

  it('retries the wasm after a failed load instead of keeping the failure', async () => {
    const real = await readFile(
      join(
        dirname(createRequire(import.meta.url).resolve('harfbuzzjs')),
        'harfbuzz-subset.wasm',
      ),
    );
    const readSubsetWasm = vi
      .fn<() => Promise<Uint8Array>>()
      .mockRejectedValueOnce(new Error('EIO'))
      .mockResolvedValue(real);
    const flaky = createNodeFontWasmLoaders({ readSubsetWasm });
    await expect(flaky.instanceAxes(ttf, { opsz: 32 }, BUDGET)).rejects.toThrow(
      'EIO',
    );
    const retried = await flaky.instanceAxes(ttf, { opsz: 32 }, BUDGET);
    expect(retried.byteLength).toBeGreaterThan(0);
    expect(readSubsetWasm).toHaveBeenCalledTimes(2);
    // Once loaded, the module is kept.
    await flaky.instanceAxes(ttf, { opsz: 32 }, BUDGET);
    expect(readSubsetWasm).toHaveBeenCalledTimes(2);
  });

  it('terminates an instancing worker on its deadline', async () => {
    const hasty = createFontNormalizer(
      createNodeFontWasmLoaders({ instanceTimeoutMs: 1 }),
    );
    const onLost = vi.fn();
    await expect(
      hasty(
        ttf,
        { family: 'Inter', variations: { opsz: 32 }, maxBytes: BUDGET },
        { onLost },
      ),
    ).resolves.toBeNull();
    expect(onLost.mock.calls).toEqual([
      ['setting its axes: Error: Font instancing exceeded its deadline'],
    ]);
  });

  it('says why a font is unusable', async () => {
    const onLost = vi.fn();
    await normalize(
      new Uint8Array([1, 2, 3, 4, 5]),
      { family: 'X', variations: {}, maxBytes: BUDGET },
      { onLost },
    );
    expect(onLost).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^reading the font: Error: ./),
    );
  });
});
