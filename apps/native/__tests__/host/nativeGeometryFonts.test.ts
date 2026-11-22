import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CANDIDATE_RENDER_LIMITS } from '@repo/renderer/render-core/candidateRenderLimits';
import { inertTextMeasurement } from './_inertTextMeasurement';
import { createStandaloneTextFragment, fontTupleKey } from '@repo/engine/nodes';
import {
  createTextLayoutMetricsRequest,
  type TextLayoutMetricsProvider,
} from '@repo/renderer/text-metrics';
import { createTextLayoutMetricsChannel } from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';
import { createNativeTextMeasurementCore } from '../../src/host/render-core/textMeasurementCore';
import {
  captureNativeGeometryFonts,
  createNativeGeometryFontSource,
  createWorkerGeometryFonts,
} from '../../src/host/render-core/nativeGeometryFonts';

const root = resolve(process.cwd(), '../..');
const file = (name: string) =>
  new Uint8Array(readFileSync(resolve(root, name)));
const wasm = file('packages/render-core/dist/render_core.wasm');
const latin = file('testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf');
const inter = file(
  'packages/render-core/src/text/text_fonts/Inter-Regular.ttf',
);
const arabic = file(
  'packages/client/product/src/assets/fonts/NotoSansArabic-Regular.ttf',
);

function metrics(
  provider: TextLayoutMetricsProvider,
  family = 'Chosen',
  text = 'Words AVATAR',
) {
  const doc = createStandaloneTextFragment({
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text,
            marks: [{ type: 'fontFamily', attrs: { value: family } }],
          },
        ],
      },
    ],
  });
  try {
    return provider.measureText(
      createTextLayoutMetricsRequest({
        nodeId: 'label',
        revision: 12,
        boxWidth: 100,
        boxHeight: 20,
        text: {
          autoResize: 'auto-both',
          maxLines: null,
          textTruncation: 'none',
          verticalAlign: 'top',
          doc,
        },
        internFont: provider.internFont,
      }),
    );
  } finally {
    doc.doc?.destroy();
  }
}

afterEach(() => vi.unstubAllGlobals());

it('replays exact installed text fonts across changes, subsets and ordered fallback registrations', async () => {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(wasm, { headers: { 'content-type': 'application/wasm' } }),
  );
  const core = createNativeTextMeasurementCore();
  const source = createNativeGeometryFontSource(core);
  const worker = createWorkerGeometryFonts();
  const ids = new Map<string, number>();
  const provider = createTextLayoutMetricsChannel(
    core.textLayoutMetrics,
    (family, weight, italic) => {
      const key = fontTupleKey(family, weight, italic);
      if (!ids.has(key)) ids.set(key, ids.size + 1);
      return ids.get(key)!;
    },
  );
  source.bind(provider, () => ids);
  const id = provider.internFont('Chosen', 400, false);
  const other = provider.internFont('Other', 400, false);
  const opts = { weight: 400, italic: false };
  const font = {
    family: 'Chosen',
    ...opts,
    hash: 'latin',
    bytes: latin,
    get resourceBytes(): readonly number[] {
      throw new Error('JSON bytes were expanded');
    },
  };
  try {
    source.install(id, id, latin, opts);
    source.install(id, 0x80000000, arabic, opts);
    source.install(other, other, arabic, {
      ...opts,
      isFallback: true,
      isEmoji: true,
    });
    // The two fallback registrations override one another even on old slots.
    source.install(id, id, latin, { ...opts, isFallback: true });
    const first = (await captureNativeGeometryFonts(provider, [], {
      faces: [font],
      missing: [],
    }))!;
    const measured = await worker.prepare(structuredClone(first));
    const firstMetrics = metrics(provider);
    expect(metrics(measured.provider)).toEqual(firstMetrics);
    expect(metrics(measured.provider, 'Chosen', 'مرحبا بالعالم')).toEqual(
      metrics(provider, 'Chosen', 'مرحبا بالعالم'),
    );
    expect(metrics(measured.provider, 'Unavailable', 'مرحبا')).toEqual(
      metrics(provider, 'Unavailable', 'مرحبا'),
    );
    expect(measured.fonts.faces[0]?.bytes).toEqual(latin);

    const refreshed = (await captureNativeGeometryFonts(
      provider,
      [],
      { faces: [font], missing: [] },
      first.cursor,
    ))!;
    expect(refreshed.module).toBeUndefined();
    expect(refreshed.installations).toEqual([]);
    expect(refreshed.faces[0]?.bytes).toBeUndefined();
    const same = await worker.prepare(structuredClone(refreshed));
    // Unchanged fonts keep the provider, and with it the measurement cache.
    expect(same.provider).toBe(measured.provider);
    expect(metrics(same.provider)).toEqual(firstMetrics);

    source.install(id, id, inter, opts);
    source.install(id, id, new Uint8Array([1, 2, 3]), opts); // Rust retains the last valid face.
    const changed = (await captureNativeGeometryFonts(
      provider,
      [],
      {
        faces: [{ family: 'Chosen', ...opts, bytes: inter, hash: 'inter' }],
        missing: [],
      },
      refreshed.cursor,
    ))!;
    expect(changed.installations).toHaveLength(2);
    const latest = await worker.prepare(structuredClone(changed));
    expect(latest.provider).not.toBe(same.provider);
    expect(latest.fonts.faces[0]?.bytes).toEqual(inter);
    expect(metrics(latest.provider)).toEqual(metrics(provider));
    expect(metrics(latest.provider).logicalSize.width).not.toBe(
      firstMetrics.logicalSize.width,
    );
    source.dispose();
    await expect(
      captureNativeGeometryFonts(provider, [], { faces: [], missing: [] }),
    ).resolves.toBeNull();
  } finally {
    worker.dispose();
    source.dispose();
    core.teardown();
  }
}, 30_000);

it('compacts only identical adjacent registrations and retains immutable views by reference', async () => {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(wasm, { headers: { 'content-type': 'application/wasm' } }),
  );
  const core = { ...inertTextMeasurement(), whenReady: async () => {} };
  const pushed = vi.spyOn(core, 'registerFont');
  const source = createNativeGeometryFontSource(core);
  const provider = createTextLayoutMetricsChannel(
    core.textLayoutMetrics,
    () => 1,
  );
  source.bind(provider, () => new Map());
  const options = { weight: 400, italic: false };
  const empty = { faces: [], missing: [] };
  const bytes = Uint8Array.of(0, 1, 2, 3);
  try {
    const view = bytes.subarray(1, 3);
    for (
      let index = 0;
      index < CANDIDATE_RENDER_LIMITS.maxResources + 1;
      index++
    )
      source.install(1, 1, bytes.subarray(1, 3), options);
    expect(pushed).toHaveBeenCalledTimes(
      CANDIDATE_RENDER_LIMITS.maxResources + 1,
    );
    const first = (await captureNativeGeometryFonts(provider, [], empty))!;
    expect(first.installations).toHaveLength(1);
    expect(first.installations[0]!.bytes.buffer).toBe(bytes.buffer);
    source.install(1, 1, bytes.subarray(0, 2), options);
    source.install(1, 1, bytes.subarray(0, 3), options);
    source.install(1, 1, view, options);
    source.install(2, 1, view, options);
    source.install(2, 2, view, options);
    source.install(2, 2, view, { ...options, weight: 700 });
    source.install(2, 2, view, { ...options, weight: 700, italic: true });
    source.install(2, 2, view, {
      ...options,
      weight: 700,
      italic: true,
      isFallback: true,
    });
    source.install(2, 2, view, {
      ...options,
      weight: 700,
      italic: true,
      isFallback: true,
      isEmoji: true,
    });
    const next = (await captureNativeGeometryFonts(
      provider,
      [],
      empty,
      first.cursor,
    ))!;
    expect(next.installations).toHaveLength(9);
    expect(next.fromRevision).toBe(1);
    expect(next.installations[2]!.bytes).toBe(view);
    const overBudgetBuffer = new ArrayBuffer(
      CANDIDATE_RENDER_LIMITS.maxInputResourceBytes + 1,
    );
    source.install(2, 2, new Uint8Array(overBudgetBuffer, 0, 1), options);
    await expect(
      captureNativeGeometryFonts(provider, [], empty, next.cursor),
    ).resolves.toBeNull();
  } finally {
    source.dispose();
    core.teardown();
  }
});

it('returns measurement to the canvas when an old worker cannot replay its evicted fonts and ordered fallbacks', async () => {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(wasm, { headers: { 'content-type': 'application/wasm' } }),
  );
  const core = createNativeTextMeasurementCore();
  const source = createNativeGeometryFontSource(core);
  const worker = createWorkerGeometryFonts();
  const families = ['Evicted', 'Earlier', 'Later', 'Absent'];
  const ids = new Map(
    families.map((family, index) => [
      fontTupleKey(family, 400, false),
      index + 1,
    ]),
  );
  const provider = createTextLayoutMetricsChannel(
    core.textLayoutMetrics,
    (family, weight, italic) =>
      ids.get(fontTupleKey(family, weight, italic)) ?? 0,
  );
  source.bind(provider, () => ids);
  const options = { weight: 400, italic: false };
  source.install(1, 1, latin, options);
  source.install(2, 2, latin, { ...options, isFallback: true });
  source.install(3, 3, inter, { ...options, isFallback: true, isEmoji: true });
  const used = ['Later', 'Evicted', 'Absent'].map((family) => ({
    family,
    ...options,
    codepoints: [],
  }));
  // The scene uses Later directly, so it precedes Earlier in the selected list.
  // Evicted is unavailable in the JS registry but still lives in the canvas core.
  const scene = {
    faces: [
      {
        family: 'Later',
        ...options,
        isFallback: true,
        hash: 'inter',
        bytes: inter,
      },
      {
        family: 'Earlier',
        ...options,
        isFallback: true,
        hash: 'latin',
        bytes: latin,
      },
    ],
    missing: [
      { family: 'Evicted', ...options },
      { family: 'Absent', ...options },
    ],
  };
  try {
    const complete = (await captureNativeGeometryFonts(provider, used, scene))!;
    const before = await worker.prepare(structuredClone(complete));
    expect(metrics(before.provider, 'Evicted')).toEqual(
      metrics(provider, 'Evicted'),
    );
    expect(metrics(before.provider, 'Absent')).toEqual(
      metrics(provider, 'Absent'),
    );
    expect(metrics(provider, 'Evicted').logicalSize).not.toEqual(
      metrics(provider, 'Absent').logicalSize,
    );

    // Valid font pushes on two unrelated slots leave both measured faces alone.
    for (let index = 0; index < CANDIDATE_RENDER_LIMITS.maxResources; index++) {
      const id = 100 + (index % 2);
      source.install(id, id, inter, options);
    }
    await expect(
      captureNativeGeometryFonts(provider, used, scene, complete.cursor),
    ).resolves.toBeNull();
    await expect(
      captureNativeGeometryFonts(provider, used, scene),
    ).resolves.toBeNull();
    // An empty usage scan can still mean an empty paragraph with inherited marks.
    await expect(
      captureNativeGeometryFonts(provider, [], { faces: [], missing: [] }),
    ).resolves.toBeNull();
  } finally {
    worker.dispose();
    source.dispose();
    core.teardown();
  }
}, 30_000);

it('releases the previous output and its selected bytes even when two outputs share wire ids', async () => {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(wasm, { headers: { 'content-type': 'application/wasm' } }),
  );
  const worker = createWorkerGeometryFonts();
  const resources = [latin, inter].map((bytes) => {
    const core = createNativeTextMeasurementCore();
    const source = createNativeGeometryFontSource(core);
    const provider = createTextLayoutMetricsChannel(
      core.textLayoutMetrics,
      () => 1,
    );
    source.bind(
      provider,
      () => new Map([[fontTupleKey('Chosen', 400, false), 1]]),
    );
    source.install(1, 1, bytes, { weight: 400, italic: false });
    return { core, source, provider };
  });
  const empty = { faces: [], missing: [] };
  try {
    const [first, second] = resources;
    const fromFirst = (await captureNativeGeometryFonts(
      first!.provider,
      [],
      empty,
    ))!;
    const initial = await worker.prepare(structuredClone(fromFirst));
    const firstMetrics = metrics(initial.provider);
    const fromSecond = (await captureNativeGeometryFonts(
      second!.provider,
      [],
      empty,
      fromFirst.cursor,
    ))!;
    expect(fromSecond.fromRevision).toBe(0);
    expect(fromSecond.module).toBeDefined();
    const replacement = await worker.prepare(structuredClone(fromSecond));
    expect(metrics(replacement.provider)).toEqual(metrics(second!.provider));
    expect(metrics(replacement.provider)).not.toEqual(firstMetrics);
    expect(() => metrics(initial.provider)).toThrow();
  } finally {
    worker.dispose();
    for (const { source, core } of resources) {
      source.dispose();
      core.teardown();
    }
  }
});
