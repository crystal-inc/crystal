import { inflateSync } from 'node:zlib';
import { hexToRgba, solidFill } from '@repo/paint';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  hashNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '@repo/engine/serialization';
import {
  CANDIDATE_RENDER_CAPABILITY_ROOT_ID,
  CANDIDATE_RENDER_IMAGE_RESOURCE_ID,
  CANDIDATE_RENDER_MISSING_FONT_FAMILY,
  buildCandidateRenderCorpus,
} from '@/features/e2e-fixtures/candidate-render/buildCandidateRenderCorpus';

const REGULAR_BYTES = Uint8Array.from([0, 1, 2, 3, 4, 5]);
const ITALIC_BYTES = Uint8Array.from([6, 7, 8, 9, 10, 11]);

function decodeRgbaPngDimensions(bytes: readonly number[]) {
  const png = Buffer.from(bytes);
  expect(png.subarray(0, 8)).toEqual(
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  );
  let offset = 8;
  let width = 0;
  let height = 0;
  const imageData: Buffer[] = [];
  let ended = false;
  while (offset < png.length) {
    if (offset + 12 > png.length) throw new Error('PNG chunk is truncated');
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > png.length) throw new Error('PNG chunk is truncated');
    const data = png.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      if (data.length !== 13 || data[8] !== 8 || data[9] !== 6) {
        throw new Error('PNG must be 8-bit RGBA');
      }
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
    } else if (type === 'IDAT') {
      imageData.push(data);
    } else if (type === 'IEND') {
      ended = true;
    }
    offset = dataEnd + 4;
  }
  if (!ended || width <= 0 || height <= 0 || imageData.length === 0) {
    throw new Error('PNG is missing required chunks');
  }
  const decoded = inflateSync(Buffer.concat(imageData));
  expect(decoded).toHaveLength(height * (1 + width * 4));
  return { width, height };
}

function installFontFetch() {
  const requests: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      const bytes = /italic/i.test(url) ? ITALIC_BYTES : REGULAR_BYTES;
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => bytes.slice().buffer,
      } as Response;
    }),
  );
  return requests;
}

afterEach(() => vi.unstubAllGlobals());

describe('buildCandidateRenderCorpus', () => {
  it('builds a fresh immutable structurally complete capability materialization', async () => {
    const requests = installFontFetch();
    const first = await buildCandidateRenderCorpus('capability-corpus');
    const second = await buildCandidateRenderCorpus('capability-corpus');

    expect(requests).toHaveLength(4);
    expect(first).not.toBe(second);
    expect(first.materialization).not.toBe(second.materialization);
    expect(first).toEqual(second);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.materialization.snapshot)).toBe(true);
    expect(Object.isFrozen(first.materialization.resources)).toBe(true);
    expect(first.rootId).toBe(CANDIDATE_RENDER_CAPABILITY_ROOT_ID);
    expect(first.materialization.snapshotHash).toBe(
      hashNativeSceneSnapshot(first.materialization.snapshot),
    );

    const snapshot = parseNativeSceneSnapshot(first.materialization.snapshot);
    expect(snapshot.rootIds).toEqual([CANDIDATE_RENDER_CAPABILITY_ROOT_ID]);
    const nodes = new Map(snapshot.nodes.map((node) => [node.name, node]));
    const root = nodes.get('Frontier render capability corpus');
    expect(root?.components.transform).toMatchObject({
      width: 960,
      height: 640,
    });

    const text = nodes.get('Typography: mixed runs');
    const paragraphs = (text?.components.text?.doc.content ??
      []) as ReadonlyArray<{
      readonly content?: ReadonlyArray<{
        readonly marks?: ReadonlyArray<{
          readonly type: string;
          readonly attrs?: { readonly value?: unknown };
        }>;
      }>;
    }>;
    const runs = paragraphs.flatMap((paragraph) => paragraph.content ?? []);
    const runStyles = runs.map((run) =>
      Object.fromEntries(
        (run.marks ?? []).map((mark) => [mark.type, mark.attrs?.value]),
      ),
    );
    expect(runStyles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fontFamily: 'Inter', fontWeight: 400 }),
        expect.objectContaining({
          fontFamily: 'Inter',
          fontWeight: 700,
          fills: [solidFill(hexToRgba('#f97316'))],
        }),
        expect.objectContaining({
          fontFamily: 'Inter',
          fontWeight: 400,
          fontStyle: 'italic',
          fills: [solidFill(hexToRgba('#2563eb'))],
        }),
      ]),
    );

    const radial = nodes.get('Radial gradient');
    expect(
      radial?.components.fills?.fills.some(
        (fill) =>
          fill.paint.type === 'radial-gradient' && fill.paint.stops.length >= 3,
      ),
    ).toBe(true);

    const image = nodes.get('Image paint');
    expect(image?.components.image?.src).toBe(
      CANDIDATE_RENDER_IMAGE_RESOURCE_ID,
    );
    const imageResource = first.materialization.resources.images.find(
      (resource) => resource.id === CANDIDATE_RENDER_IMAGE_RESOURCE_ID,
    );
    expect(imageResource?.mimeType).toBe('image/png');
    expect(decodeRgbaPngDimensions(imageResource?.bytes ?? [])).toEqual({
      width: imageResource?.width,
      height: imageResource?.height,
    });

    expect(
      nodes
        .get('Inner shadow')
        ?.components.effects?.effects.some(
          (effect) => effect.type === 'innerShadow',
        ),
    ).toBe(true);
    expect(
      nodes
        .get('Background blur overlay')
        ?.components.effects?.effects.some(
          (effect) => effect.type === 'backgroundBlur',
        ),
    ).toBe(true);
    expect(
      nodes.get('Corner smoothing')?.components.cornerSmoothing
        ?.cornerSmoothing,
    ).toBeGreaterThan(0);

    expect(
      first.materialization.resources.fonts.map(
        ({ family, weight, style }) => `${family}:${weight}:${style}`,
      ),
    ).toEqual(['Inter:400:italic', 'Inter:400:normal', 'Inter:700:normal']);
    for (const font of first.materialization.resources.fonts) {
      expect(font.bytes).toEqual(
        font.style === 'italic' ? [...ITALIC_BYTES] : [...REGULAR_BYTES],
      );
    }
  });

  it('changes only the fixed text family and omits that tuple for missing-font readiness', async () => {
    installFontFetch();
    const capability = await buildCandidateRenderCorpus('capability-corpus');
    const missing = await buildCandidateRenderCorpus('missing-font-readiness');

    expect(
      missing.materialization.resources.fonts.some(
        (font) => font.family === CANDIDATE_RENDER_MISSING_FONT_FAMILY,
      ),
    ).toBe(false);
    const missingSnapshot = parseNativeSceneSnapshot(
      missing.materialization.snapshot,
    );
    const serialized = JSON.stringify(missingSnapshot);
    expect(serialized).toContain(CANDIDATE_RENDER_MISSING_FONT_FAMILY);
    expect(
      serialized.replaceAll(CANDIDATE_RENDER_MISSING_FONT_FAMILY, 'Inter'),
    ).toBe(JSON.stringify(capability.materialization.snapshot));
    expect(missing.materialization.snapshotHash).toBe(
      hashNativeSceneSnapshot(missing.materialization.snapshot),
    );
  });

  it('fails closed when either bundled font response is unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 503 }) as Response),
    );
    await expect(
      buildCandidateRenderCorpus('capability-corpus'),
    ).rejects.toThrow(/bundled Inter.*503/i);
  });
});
