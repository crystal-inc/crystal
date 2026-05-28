import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeEach, vi } from 'vitest';

type FakeFontFace = {
  family: string;
  source: ArrayBuffer;
  descriptors: { weight?: string; style?: string; unicodeRange?: string } | undefined;
  load: ReturnType<typeof vi.fn>;
};

// Inter Variable TTF — canonical copy lives in apps/web/src/assets/fonts/.
// Tests read directly from that runtime location to avoid an 843KB duplicate.
const INTER_TTF_PATH = join(
  __dirname,
  '../../../../../../apps/web/src/assets/fonts/InterVariable.ttf',
);
let interTtfBuffer: ArrayBuffer | null = null;
function loadInterTtf(): ArrayBuffer {
  if (!interTtfBuffer) {
    const data = readFileSync(INTER_TTF_PATH);
    interTtfBuffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  }
  return interTtfBuffer.slice(0);
}

async function importRegistry() {
  return import('../../../../src/shapes/text/harfbuzzjs/fontRegistry');
}

async function importShape() {
  return import('../../../../src/shapes/text/harfbuzzjs/shapeCodepointsToGlyphs');
}

describe('harfbuzzjs shapeCodepointsToGlyphs', () => {
  beforeEach(() => {
    vi.resetModules();

    const fontFaceCtor = vi.fn(
      (
        family: string,
        source: ArrayBuffer,
        descriptors?: { weight?: string; style?: string; unicodeRange?: string },
      ): FakeFontFace => ({
        family,
        source,
        descriptors,
        load: vi.fn().mockResolvedValue({ family }),
      }),
    );
    vi.stubGlobal('FontFace', fontFaceCtor);
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { add: vi.fn(), delete: vi.fn() },
    });
  });

  it('returns positive glyph IDs for "Hello" codepoints when Inter is loaded', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const { shapeCodepointsToGlyphs } = await importShape();
    await registerFont('Inter', loadInterTtf(), { weight: 400 });
    const entry = getRegistered('Inter', 400, false);
    expect(entry).not.toBeNull();

    // 'H', 'e', 'l', 'l', 'o' → after dedupe: 'H', 'e', 'l', 'o'
    const codepoints = ['H', 'e', 'l', 'l', 'o'].map((c) => c.codePointAt(0)!);
    const out = await shapeCodepointsToGlyphs(entry!, codepoints);

    // After dedupe, Map should hold 4 distinct entries.
    expect(out.size).toBe(4);
    for (const cp of codepoints) {
      const gid = out.get(cp);
      expect(gid).toBeDefined();
      // Inter covers all of "Hello" — every glyph id must be > 0.
      expect(gid!).toBeGreaterThan(0);
    }
  });

  it('filters codepoints Inter does not cover (cmap miss / notdef) out of the output Map', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const { shapeCodepointsToGlyphs } = await importShape();
    await registerFont('Inter', loadInterTtf(), { weight: 400 });
    const entry = getRegistered('Inter', 400, false);
    expect(entry).not.toBeNull();

    // '中' (CJK) is not in Inter's cmap → omitted from the output entirely
    // (matches `extractAllCodepointsFromFace`'s behaviour — it walks the
    // cmap, so uncovered codepoints by definition can't appear).
    const out = await shapeCodepointsToGlyphs(entry!, [0x4e2d]);
    expect(out.has(0x4e2d)).toBe(false);
    expect(out.size).toBe(0);
  });

  it('mixed-coverage input: keeps covered codepoints, drops uncovered ones', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const { shapeCodepointsToGlyphs } = await importShape();
    await registerFont('Inter', loadInterTtf(), { weight: 400 });
    const entry = getRegistered('Inter', 400, false);
    expect(entry).not.toBeNull();

    // 'A' (covered) + CJK '中' (uncovered) — only 'A' must survive.
    const out = await shapeCodepointsToGlyphs(entry!, [0x41, 0x4e2d]);
    expect(out.size).toBe(1);
    expect(out.has(0x41)).toBe(true);
    expect(out.has(0x4e2d)).toBe(false);
  });

  it('returns an empty Map for empty input', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const { shapeCodepointsToGlyphs } = await importShape();
    await registerFont('Inter', loadInterTtf(), { weight: 400 });
    const entry = getRegistered('Inter', 400, false);
    expect(entry).not.toBeNull();

    const out = await shapeCodepointsToGlyphs(entry!, []);
    expect(out.size).toBe(0);
  });

  it('dedupes repeated codepoints in the input', async () => {
    const { registerFont, getRegistered } = await importRegistry();
    const { shapeCodepointsToGlyphs } = await importShape();
    await registerFont('Inter', loadInterTtf(), { weight: 400 });
    const entry = getRegistered('Inter', 400, false);
    expect(entry).not.toBeNull();

    // Three distinct codepoints with a repeat.
    const out = await shapeCodepointsToGlyphs(entry!, [0x61, 0x62, 0x63, 0x61]);
    expect(out.size).toBe(3);
    expect(out.has(0x61)).toBe(true);
    expect(out.has(0x62)).toBe(true);
    expect(out.has(0x63)).toBe(true);
  });
});
