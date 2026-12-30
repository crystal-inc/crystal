import { describe, expect, it } from 'vitest';
import type {
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import {
  createFontNormalizer,
  DEFAULT_CAPTURE_LIMITS,
  type CaptureHost,
} from '../../src';
import {
  captureSourceFonts,
  MAX_CONCURRENT_FONT_JOBS,
} from '../../src/fonts/capture-source-fonts';
import { createNodeFontWasmLoaders } from '../../src/fonts/node-font-loaders';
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
        bytes: url.includes('variable')
          ? VARIABLE
          : new Uint8Array([0, 1, 0, 0]),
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

const synthesisWarnings = <T extends { message: string }>(warnings: T[]) =>
  warnings.filter((warning) => warning.message.includes('synthesize'));

describe('captureSourceFonts: the face the browser matches', () => {
  it('embeds previously measured faces without reading a restored page again', async () => {
    const faces = [face('600', 'first'), face('600', 'second')];
    const { host, normalized } = fakeHost([], {
      host: {
        evaluate: async () => {
          throw new Error('late source DOM read');
        },
        readStyleSheets: async () => {
          throw new Error('late stylesheet read');
        },
      },
    });
    const empty = await captureSourceFonts(
      host,
      tree({ weight: 400 }),
      DEFAULT_CAPTURE_LIMITS,
      { faces: [] },
    );
    expect(normalized).toEqual([]);
    expect(empty.fonts).toEqual([]);

    const captured = tree({ weight: 600 });
    const result = await captureSourceFonts(
      host,
      captured,
      DEFAULT_CAPTURE_LIMITS,
      { faces },
    );
    expect(normalized).toEqual(['second']);
    expect(result.fonts).toHaveLength(1);
    result.apply();
    expect(captured.fonts).toHaveLength(1);
  });

  it('embeds the face chosen by CSS weight order and declaration order across families', async () => {
    const { host, normalized } = fakeHost([
      face('600', 'first', 'Tie'),
      face('600', 'second', 'Tie'),
      face('500', 'medium-up', 'Medium'),
      face('400', 'medium-down', 'Medium'),
      face('200', 'light-down', 'Light'),
      face('400', 'light-up', 'Light'),
      face('700', 'heavy-up', 'Heavy'),
      face('500', 'heavy-down', 'Heavy'),
      face('300', 'medium-distant-down', 'OutOfRange'),
      face('520', 'medium-near-up', 'OutOfRange'),
      face('400', 'maximum-distant-down', 'AtFiveHundred'),
      face('501', 'maximum-near-up', 'AtFiveHundred'),
    ]);
    const result = await captureSourceFonts(
      host,
      tree(
        { family: 'Tie', weight: 600 },
        { family: 'Medium', weight: 450 },
        { family: 'Light', weight: 300 },
        { family: 'Heavy', weight: 600 },
        { family: 'OutOfRange', weight: 450 },
        { family: 'AtFiveHundred', weight: 500 },
      ),
      DEFAULT_CAPTURE_LIMITS,
    );
    expect([...normalized].sort()).toEqual([
      'heavy-up',
      'light-down',
      'maximum-distant-down',
      'medium-distant-down',
      'medium-up',
      'second',
    ]);
    expect(result.fonts).toHaveLength(6);
  });
});

describe('captureSourceFonts: a font that cannot be embedded', () => {
  it('says why in its warning, for every file it tried', async () => {
    const { host } = fakeHost(
      [
        { ...face('400', 'broken', 'Broken'), urls: ['broken', 'gone'] },
        face('400', 'crashing', 'Crashing'),
        { ...face('400', 'none', 'Fileless'), urls: [] },
      ],
      {
        host: {
          readLoadedAsset: async (url) =>
            url === 'gone' ? null : `data:font/ttf;base64,${btoa(url)}`,
          normalizeFont: async (bytes, _request, options) => {
            if (Buffer.from(bytes).toString() === 'crashing')
              throw new Error('the worker is gone');
            options?.onLost?.('reading the font: Error: no head table');
            return null;
          },
        },
      },
    );
    const { warnings } = await captureSourceFonts(
      host,
      tree(
        { family: 'Broken', weight: 400 },
        { family: 'Crashing', weight: 400 },
        { family: 'Fileless', weight: 400 },
      ),
      DEFAULT_CAPTURE_LIMITS,
    );
    const why = (family: string) =>
      warnings
        .find(({ path }) => path?.[0] === family)
        ?.message.match(/\((.*)\)$/)?.[1];
    expect(why('Broken')).toBe(
      'reading the font: Error: no head table; the file could not be read',
    );
    expect(why('Crashing')).toBe('Error: the worker is gone');
    expect(why('Fileless')).toBe('the page names no file for it');
  });
});

describe('captureSourceFonts: the synthesized-bold warning', () => {
  it('warns about a lighter weight only when the page allows synthesis', async () => {
    const { host } = fakeHost([face('400', 'static')]);
    const forbidden = await captureSourceFonts(
      host,
      tree({ weight: 700, synthesis: false }),
      DEFAULT_CAPTURE_LIMITS,
    );
    expect(synthesisWarnings(forbidden.warnings)).toEqual([]);

    const result = await captureSourceFonts(
      host,
      tree({ weight: 700 }),
      DEFAULT_CAPTURE_LIMITS,
    );
    const warnings = synthesisWarnings(result.warnings);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({
      code: 'STYLE_UNSUPPORTED',
      path: ['Fam'],
    });
    expect(warnings[0]!.message).toContain('up to weight 400');
    expect(warnings[0]!.message).toContain('700');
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

  it('uses the browser-matched face to decide warnings even when normalization uses a fallback', async () => {
    const { host, normalized } = fakeHost(
      [
        face('500', 'matched-light', 'LightFallback'),
        face('300', 'fallback-light', 'LightFallback'),
        face('800', 'matched-bold', 'BoldFallback'),
        face('500', 'fallback-bold', 'BoldFallback'),
      ],
      { failing: ['matched-light', 'matched-bold'] },
    );
    const result = await captureSourceFonts(
      host,
      tree(
        { family: 'LightFallback', weight: 700 },
        { family: 'BoldFallback', weight: 900 },
      ),
      DEFAULT_CAPTURE_LIMITS,
    );
    expect(normalized.filter((url) => url.endsWith('-light'))).toEqual([
      'matched-light',
      'fallback-light',
    ]);
    expect(result.fonts.map(({ family }) => family).sort()).toEqual([
      'BoldFallback',
      'LightFallback',
    ]);
    const warnings = synthesisWarnings(result.warnings);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.path).toEqual(['LightFallback']);
    expect(warnings[0]!.message).toContain('up to weight 500');
    expect(warnings[0]!.message).not.toContain('300');
  });

  describe('a variable face whose @font-face declares no weight', () => {
    it('warns for a single lighter weight but uses font axes when weight is auto', async () => {
      const { host } = fakeHost(
        [
          face('auto', 'variable-auto', 'Implicit'),
          face('400', 'variable-single', 'Explicit'),
        ],
        { host: { fontFaceAutoWeight: 'font-range' } },
      );
      const result = await captureSourceFonts(
        host,
        tree(
          { family: 'Implicit', weight: 600 },
          { family: 'Explicit', weight: 600 },
        ),
        DEFAULT_CAPTURE_LIMITS,
      );
      expect(result.fonts.map(({ family }) => family).sort()).toEqual([
        'Explicit',
        'Implicit',
      ]);
      expect(
        synthesisWarnings(result.warnings).map(({ path }) => path),
      ).toEqual([['Explicit']]);
    });

    it('is synthesized by an engine that treats it as normal, the default', async () => {
      const { host } = fakeHost([face('auto', 'variable')]);
      const result = await captureSourceFonts(
        host,
        tree({ weight: 600 }),
        DEFAULT_CAPTURE_LIMITS,
      );
      const warnings = synthesisWarnings(result.warnings);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]!.message).toContain('declares no weight');
    });
  });
});

describe('captureSourceFonts: one normalization per distinct instance', () => {
  const normalizeInter = createFontNormalizer(createNodeFontWasmLoaders());

  /** Optically sized text at `sizes`: Inter's `opsz` runs 14–32, so 12/14 and 48/64 clamp together. */
  function opticalTree(sizes: number[], weight?: number): WebImportLayerTree {
    return {
      root: {
        kind: 'frame',
        name: 'page',
        rect: { x: 0, y: 0, width: 100, height: 100 },
        children: sizes.map(
          (fontSize, index) =>
            ({
              kind: 'text',
              name: `text ${index}`,
              rect: { x: 0, y: 0, width: 10, height: 10 },
              text: {
                characters: 'Heading',
                fontSize,
                fontFamily: '"Inter", sans-serif',
                color: { r: 0, g: 0, b: 0, a: 1 },
                fontWeight: weight ?? (index % 2 ? 600 : 400),
                fontOpticalSizing: true,
              },
            }) as unknown as WebImportLayerNode,
        ),
      } as unknown as WebImportLayerNode,
      assets: [],
    };
  }

  /**
   * A host serving variable Inter at one URL, through the real normalizer. `oneAtATime` stands
   * for the capture before instances were shared: every request normalized on its own, each
   * waiting for the last, and nothing reported about the source's axes.
   */
  function interHost(oneAtATime: boolean) {
    const calls: Record<string, number>[] = [];
    let inFlight = 0;
    let peak = 0;
    let queue: Promise<unknown> = Promise.resolve();
    const normalizeFont: CaptureHost['normalizeFont'] = (bytes, request) => {
      const run = async () => {
        calls.push({ ...request.variations });
        peak = Math.max(peak, ++inFlight);
        try {
          const font = await normalizeInter(bytes, request);
          if (!font || !oneAtATime) return font;
          const { sourceAxes: _ignored, ...rest } = font;
          return rest;
        } finally {
          inFlight--;
        }
      };
      if (!oneAtATime) return run();
      const next = queue.then(run);
      queue = next.catch(() => undefined);
      return next;
    };
    const { host } = fakeHost([face('100 900', 'inter.ttf', 'Inter')], {
      host: {
        readLoadedAsset: async () =>
          `data:font/ttf;base64,${Buffer.from(VARIABLE).toString('base64')}`,
        normalizeFont,
      },
    });
    return { host, calls, peak: () => peak };
  }

  const SIZES = [12, 14, 20, 48, 64, 14];

  it('publishes exactly what normalizing every request on its own did', async () => {
    const shared = interHost(false);
    const alone = interHost(true);
    const sharedTree = opticalTree(SIZES);
    const aloneTree = opticalTree(SIZES);
    const a = await captureSourceFonts(
      shared.host,
      sharedTree,
      DEFAULT_CAPTURE_LIMITS,
    );
    const b = await captureSourceFonts(
      alone.host,
      aloneTree,
      DEFAULT_CAPTURE_LIMITS,
    );
    a.apply();
    b.apply();
    expect(a.fonts).toEqual(b.fonts);
    expect(a.warnings).toEqual(b.warnings);
    expect(sharedTree).toEqual(aloneTree);
    // Five distinct requests (opsz 12, 14, 20, 48, 64) build three instances (14, 20, 32).
    expect(
      alone.calls.map((call) => call.opsz).sort((x, y) => x! - y!),
    ).toEqual([12, 14, 20, 48, 64]);
    expect(shared.calls).toHaveLength(3);
    expect(new Set(a.fonts.map((font) => font.family))).toEqual(
      new Set(['Inter [opsz 14]', 'Inter [opsz 20]', 'Inter [opsz 32]']),
    );
  });

  it("runs a source's requests concurrently once its first has reported its axes", async () => {
    const shared = interHost(false);
    await captureSourceFonts(
      shared.host,
      opticalTree(SIZES),
      DEFAULT_CAPTURE_LIMITS,
    );
    expect(shared.peak()).toBeGreaterThan(1);
    expect(shared.peak()).toBeLessThanOrEqual(MAX_CONCURRENT_FONT_JOBS);
  });

  it('charges retained decoded bytes once per shared instance', async () => {
    // Three requests retain ~1.87 MB if each is normalized separately. The two
    // distinct instances shared by the real normalizer retain ~1.25 MB.
    const limits = {
      ...DEFAULT_CAPTURE_LIMITS,
      maxRetainedResourceBytes: 1_750_000,
    };
    const texts = () => opticalTree([12, 14, 20], 400);
    await expect(
      captureSourceFonts(interHost(true).host, texts(), limits),
    ).rejects.toThrow('source fonts exceed the decoded resource budget');
    const captured = await captureSourceFonts(
      interHost(false).host,
      texts(),
      limits,
    );
    expect(captured.fonts).toHaveLength(2);
  });
});

describe('captureSourceFonts: cancellation', () => {
  /** Eight families, each one static face; every normalization waits until the test lets it go. */
  function heldHost() {
    const families = Array.from({ length: 8 }, (_, index) => `Fam${index}`);
    const signals: (AbortSignal | undefined)[] = [];
    const held: (() => void)[] = [];
    const { host, normalized } = fakeHost(
      families.map((family) => face('400', `${family}.ttf`, family)),
    );
    const normalizeFont = host.normalizeFont;
    host.normalizeFont = async (bytes, request, options) => {
      signals.push(options?.signal);
      await new Promise<void>((resolve) => held.push(resolve));
      return normalizeFont(bytes, request, options);
    };
    const texts = tree(...families.map((family) => ({ weight: 400, family })));
    return { host, normalized, signals, held, texts };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it('starts no queued normalization once its signal aborts, and tells the running ones', async () => {
    const { host, signals, held, texts } = heldHost();
    const controller = new AbortController();
    const run = captureSourceFonts(host, texts, DEFAULT_CAPTURE_LIMITS, {
      signal: controller.signal,
    });
    await settle();
    expect(signals).toHaveLength(MAX_CONCURRENT_FONT_JOBS);
    const reason = new Error('the font step timed out');
    controller.abort(reason);
    // This host ignores the signal, so its running jobs finish; nothing queued starts after them.
    for (const letGo of held.splice(0)) letGo();
    await expect(run).rejects.toBe(reason);
    await settle();
    // The four running jobs were told; the four queued behind them never reached the host.
    expect(signals).toHaveLength(MAX_CONCURRENT_FONT_JOBS);
    expect(signals.every((signal) => signal?.aborted)).toBe(true);
  });
});
