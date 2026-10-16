import { describe, expect, it } from 'vitest';
import type { WebImportLayerNode, WebImportLayerTree } from '@repo/api-contracts';
import { DEFAULT_CAPTURE_LIMITS, type CaptureHost } from '../../src';
import { captureSourceFonts } from '../../src/fonts/capture-source-fonts';
import type { SourceFontFace } from '../../src/fonts/source-font-faces';
import { fontFixture, VARIABLE_TTF_URL } from './_fontFixtures';

const VARIABLE = fontFixture(VARIABLE_TTF_URL);

/**
 * A host whose page declares `faces` and loaded a font at every face URL. Normalizing a URL
 * listed in `failing` fails; a URL containing `variable` normalizes to variable Inter (a `wght`
 * axis over 100–900), any other to bytes with no readable axes, as a static face has.
 */
function fakeHost(
  faces: SourceFontFace[],
  options: { failing?: string[]; host?: Partial<CaptureHost> } = {},
) {
  const normalized: string[] = [];
  const host: CaptureHost = {
    newStateKey: () => '__t',
    evaluate: (async () => faces) as CaptureHost['evaluate'],
    captureVisualRegion: async () => null,
    readStyleSheets: async () => [],
    readLoadedAsset: async (url) =>
      `data:font/ttf;base64,${Buffer.from(url).toString('base64')}`,
    normalizeFont: async (bytes, request) => {
      const url = Buffer.from(bytes).toString();
      normalized.push(url);
      if (options.failing?.includes(url)) return null;
      return {
        bytes: url.includes('variable') ? VARIABLE : new Uint8Array([0, 1, 0, 0]),
        format: 'ttf',
        family: request.family,
      };
    },
    imageSize: async () => null,
    ...options.host,
  };
  return { host, normalized };
}

function face(weight: string, url: string, family = 'Fam'): SourceFontFace {
  return { family, weight, italic: false, urls: [url] };
}

function tree(
  ...texts: { weight: number; family?: string; synthesis?: false }[]
): WebImportLayerTree {
  const children = texts.map(
    ({ weight, family = 'Fam', synthesis }) =>
      ({
        kind: 'text',
        name: 'text',
        rect: { x: 0, y: 0, width: 10, height: 10 },
        text: {
          characters: 'Heading',
          fontSize: 16,
          fontFamily: `"${family}", sans-serif`,
          color: { r: 0, g: 0, b: 0, a: 1 },
          fontWeight: weight,
          ...(synthesis === false ? { fontSynthesisWeight: false } : {}),
        },
      }) as unknown as WebImportLayerNode,
  );
  return {
    root: {
      kind: 'frame',
      name: 'page',
      rect: { x: 0, y: 0, width: 100, height: 100 },
      children,
    } as unknown as WebImportLayerNode,
    assets: [],
  };
}

const synthesisWarnings = (warnings: { message: string }[]) =>
  warnings.filter((warning) => warning.message.includes('synthesize'));

describe('captureSourceFonts: the face the browser matches', () => {
  it('takes the LAST declared of two faces with the same range', async () => {
    const { host, normalized } = fakeHost([face('600', 'first'), face('600', 'second')]);
    await captureSourceFonts(host, tree({ weight: 600 }), DEFAULT_CAPTURE_LIMITS);
    expect(normalized[0]).toBe('second');
  });

  it.each([
    // desired 400–500: ≥ desired up to 500 ascending comes before anything lighter
    { desired: 450, faces: [face('500', 'up'), face('400', 'down')], matched: 'up' },
    // desired < 400: lighter descending comes before heavier
    { desired: 300, faces: [face('200', 'down'), face('400', 'up')], matched: 'down' },
    // desired > 500: heavier ascending comes before lighter
    { desired: 600, faces: [face('700', 'up'), face('500', 'down')], matched: 'up' },
  ])(
    'breaks an equal distance above and below $desired the way CSS does',
    async ({ desired, faces, matched }) => {
      const { host, normalized } = fakeHost(faces);
      await captureSourceFonts(host, tree({ weight: desired }), DEFAULT_CAPTURE_LIMITS);
      expect(normalized[0]).toBe(matched);
    },
  );

  it.each([
    { desired: 450, faces: [face('300', 'down'), face('520', 'up')], matched: 'down' },
    { desired: 500, faces: [face('400', 'down'), face('501', 'up')], matched: 'down' },
  ])(
    'prefers the CSS search order over the nearer face for $desired',
    async ({ desired, faces, matched }) => {
      const { host, normalized } = fakeHost(faces);
      await captureSourceFonts(host, tree({ weight: desired }), DEFAULT_CAPTURE_LIMITS);
      expect(normalized[0]).toBe(matched);
    },
  );
});

describe('captureSourceFonts: the synthesized-bold warning', () => {
  it('warns when the matched face declares only a lighter weight', async () => {
    const { host } = fakeHost([face('400', 'static')]);
    const result = await captureSourceFonts(host, tree({ weight: 700 }), DEFAULT_CAPTURE_LIMITS);
    const warnings = synthesisWarnings(result.warnings);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ code: 'STYLE_UNSUPPORTED', path: ['Fam'] });
    expect(warnings[0]!.message).toContain('up to weight 400');
    expect(warnings[0]!.message).toContain('700');
  });

  it('says nothing when the page forbids synthesizing the weight', async () => {
    const { host } = fakeHost([face('400', 'static')]);
    const result = await captureSourceFonts(
      host,
      tree({ weight: 700, synthesis: false }),
      DEFAULT_CAPTURE_LIMITS,
    );
    expect(synthesisWarnings(result.warnings)).toEqual([]);
  });

  it('keeps a run that forbids synthesis apart from one that allows it', async () => {
    const { host } = fakeHost([face('400', 'static')]);
    const result = await captureSourceFonts(
      host,
      // The forbidding run is read first, so merging the two would silence the warning.
      tree({ weight: 700 }, { weight: 700, synthesis: false }),
      DEFAULT_CAPTURE_LIMITS,
    );
    expect(synthesisWarnings(result.warnings)).toHaveLength(1);
  });

  it('names the matched face when only a lighter fallback could be normalized', async () => {
    const { host, normalized } = fakeHost([face('500', 'matched'), face('300', 'fallback')], {
      failing: ['matched'],
    });
    const result = await captureSourceFonts(host, tree({ weight: 700 }), DEFAULT_CAPTURE_LIMITS);
    expect(normalized).toEqual(['matched', 'fallback']);
    expect(result.fonts).toHaveLength(1);
    const warnings = synthesisWarnings(result.warnings);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.message).toContain('up to weight 500');
    expect(warnings[0]!.message).not.toContain('300');
  });

  it('does not warn when the browser matched a real bold Crystal could not normalize', async () => {
    const { host } = fakeHost([face('800', 'matched'), face('500', 'fallback')], {
      failing: ['matched'],
    });
    const result = await captureSourceFonts(host, tree({ weight: 900 }), DEFAULT_CAPTURE_LIMITS);
    expect(result.fonts).toHaveLength(1);
    expect(synthesisWarnings(result.warnings)).toEqual([]);
  });

  describe('a variable face whose @font-face declares no weight', () => {
    it('is drawn as a real instance by an engine that reads its weight range from the font', async () => {
      const { host } = fakeHost([face('auto', 'variable')], {
        host: { fontFaceAutoWeight: 'font-range' },
      });
      const result = await captureSourceFonts(host, tree({ weight: 600 }), DEFAULT_CAPTURE_LIMITS);
      expect(synthesisWarnings(result.warnings)).toEqual([]);
    });

    it('is synthesized by an engine that treats it as normal, the default', async () => {
      const { host } = fakeHost([face('auto', 'variable')]);
      const result = await captureSourceFonts(host, tree({ weight: 600 }), DEFAULT_CAPTURE_LIMITS);
      const warnings = synthesisWarnings(result.warnings);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]!.message).toContain('declares no weight');
    });

    it('is synthesized by every engine when it declares a single lighter weight', async () => {
      const { host } = fakeHost([face('400', 'variable')], {
        host: { fontFaceAutoWeight: 'font-range' },
      });
      const result = await captureSourceFonts(host, tree({ weight: 600 }), DEFAULT_CAPTURE_LIMITS);
      expect(synthesisWarnings(result.warnings)).toHaveLength(1);
    });
  });
});
