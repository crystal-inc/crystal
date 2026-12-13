import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { fontTupleKey } from '@repo/engine/nodes';
import {
  createIsolatedGeometrySession,
  type LocalGeometryRequest,
  type SceneFonts,
} from '@repo/product/isolated-geometry';
import { createTextLayoutMetricsChannel } from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';
import type { TextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import { createNativeTextMeasurementCore } from '../../src/host/render-core/textMeasurementCore';
import {
  captureNativeGeometryFonts,
  createNativeGeometryFontSource,
  createWorkerGeometryFonts,
  releaseSceneGeometryFonts,
  type NativeGeometryFontCursor,
} from '../../src/host/render-core/nativeGeometryFonts';

const root = resolve(process.cwd(), '../..');
const file = (name: string) =>
  new Uint8Array(readFileSync(resolve(root, name)));
const wasm = file('packages/render-core/dist/render_core.wasm');
const inter = file(
  'packages/render-core/src/text/text_fonts/Inter-Regular.ttf',
);
const lobster = file('testing/e2e/fixtures/fonts/lobster-latin-400-normal.ttf');

const regular = { weight: 400, italic: false };
/** What the editor's font residency answers for the scene: its faces and a fallback. */
const residentFonts: SceneFonts = {
  faces: [
    { family: 'Inter', ...regular, hash: 'inter', bytes: inter },
    {
      family: 'Lobster',
      ...regular,
      hash: 'lobster',
      bytes: lobster,
      isFallback: true,
    },
  ],
  missing: [],
};

/** An auto-layout column whose children are stored at 0,0, as an agent writes them. */
const REQUEST: LocalGeometryRequest = {
  op: 'geometry',
  documentId: 'background-file',
  rootIds: ['card'],
  crystal: `<Crystal version="1">
  <Page id="p1" name="Home">
    <Frame id="card" x={40} y={60} w={320} h={10} layout="column" padding={24} gap={12} hSizing="hug">
      <Text id="title" x={0} y={0} w={10} h={10} autoResize="auto-width">Quarterly review</Text>
      <Text id="lead" x={0} y={0} w={10} h={10} autoResize="auto-width">Revenue grew in every region this quarter.</Text>
      <Rect id="rule" x={0} y={0} w={120} h={4} />
    </Frame>
  </Page>
</Crystal>`,
};

/** The geometry worker's own composition: its scratch scene measured with the fonts it is sent. */
function geometryWorker(
  capture: (
    usages: Parameters<typeof captureNativeGeometryFonts>[1],
    cursor: NativeGeometryFontCursor | null,
  ) => ReturnType<typeof captureNativeGeometryFonts>,
) {
  const session = createIsolatedGeometrySession();
  const fonts = createWorkerGeometryFonts();
  return {
    measure: (request: LocalGeometryRequest) =>
      session.measure(request, {
        loadFonts: async (usages) => {
          const packet = await capture(usages, fonts.cursor());
          if (!packet) throw new Error('no font packet');
          return fonts.prepare(structuredClone(packet));
        },
      }),
    dispose() {
      session.dispose();
      fonts.dispose();
    },
  };
}

function boxesOf(
  result: Awaited<ReturnType<ReturnType<typeof geometryWorker>['measure']>>,
) {
  return new Map(result.boxes);
}

afterEach(() => vi.unstubAllGlobals());

it('measures an auto-layout file with no canvas open at the positions and sizes the canvas lays out', async () => {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(wasm, { headers: { 'content-type': 'application/wasm' } }),
  );
  // No canvas: the worker is sent only what the editor's font residency holds.
  const background = geometryWorker((usages, cursor) =>
    captureNativeGeometryFonts(null, usages, residentFonts, cursor),
  );
  // The same design measured with a canvas's replayed fonts, as an open file is.
  const core = createNativeTextMeasurementCore();
  const source = createNativeGeometryFontSource(core);
  const ids = new Map<string, number>();
  const provider: TextLayoutMetricsProvider = createTextLayoutMetricsChannel(
    core.textLayoutMetrics,
    (family, weight, italic) => {
      const key = fontTupleKey(family, weight, italic);
      if (!ids.has(key)) ids.set(key, ids.size + 1);
      return ids.get(key)!;
    },
  );
  source.bind(provider, () => ids);
  for (const face of residentFonts.faces) {
    const id = provider.internFont(face.family, face.weight, face.italic);
    source.install(id, id, face.bytes, {
      ...regular,
      ...(face.isFallback ? { isFallback: true } : {}),
    });
  }
  const canvas = geometryWorker((usages, cursor) =>
    captureNativeGeometryFonts(provider, usages, residentFonts, cursor),
  );
  try {
    const measured = boxesOf(await background.measure(REQUEST));
    const title = measured.get('title')!;
    const lead = measured.get('lead')!;
    const rule = measured.get('rule')!;
    const card = measured.get('card')!;
    // Laid out, not the stored 0,0 and 10 × 10.
    expect(title).toMatchObject({ x: 24, y: 24 });
    expect(title.width).toBeGreaterThan(80);
    expect(title.height).toBeGreaterThan(10);
    expect(lead.y).toBe(title.y + title.height + 12);
    expect(lead.width).toBeGreaterThan(title.width);
    expect(rule).toMatchObject({ x: 24, width: 120, height: 4 });
    expect(rule.y).toBe(lead.y + lead.height + 12);
    expect(card.height).toBe(rule.y + rule.height + 24);
    expect(card.width).toBe(lead.width + 48);

    // The same boxes a canvas measures, and they stay right on a warm worker.
    expect(measured).toEqual(boxesOf(await canvas.measure(REQUEST)));
    expect(boxesOf(await background.measure(REQUEST))).toEqual(measured);
  } finally {
    background.dispose();
    canvas.dispose();
    source.dispose();
    core.teardown();
  }
}, 30_000);

it('sends only new faces to a warm worker, and starts a fresh replay once the faces outgrow its budget', async () => {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(wasm, { headers: { 'content-type': 'application/wasm' } }),
  );
  const bytes = new Uint8Array([1, 2, 3]);
  const scene = (prefix: string, count: number): SceneFonts => ({
    faces: Array.from({ length: count }, (_, index) => ({
      family: `${prefix}${index}`,
      ...regular,
      hash: `${prefix}${index}`,
      bytes,
    })),
    missing: [],
  });
  const half = 300;
  const first = (await captureNativeGeometryFonts(
    null,
    [],
    scene('First', half),
  ))!;
  expect(
    first.installations.filter((entry) => entry.bytes === bytes),
  ).toHaveLength(half);
  // The same faces again: nothing to replay on a worker that holds them.
  const again = (await captureNativeGeometryFonts(
    null,
    [],
    scene('First', half),
    first.cursor,
  ))!;
  expect(again.cursor.source).toBe(first.cursor.source);
  expect(again.module).toBeUndefined();
  expect(again.installations).toEqual([]);
  // Beside the first scene's faces these exceed the replay budget.
  const second = (await captureNativeGeometryFonts(
    null,
    [],
    scene('Second', half),
    again.cursor,
  ))!;
  expect(second.cursor.source).not.toBe(first.cursor.source);
  expect(second.fromRevision).toBe(0);
  expect(second.module).toBeDefined();
  expect(second.installations.map((entry) => entry.familyId)).toEqual(
    Array.from({ length: half }, (_, index) => index + 1),
  );
});

it('keeps canvas and background replays apart on one warm worker', async () => {
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(wasm, { headers: { 'content-type': 'application/wasm' } }),
  );
  const core = createNativeTextMeasurementCore();
  const source = createNativeGeometryFontSource(core);
  const ids = new Map<string, number>();
  const provider: TextLayoutMetricsProvider = createTextLayoutMetricsChannel(
    core.textLayoutMetrics,
    (family, weight, italic) => {
      const key = fontTupleKey(family, weight, italic);
      if (!ids.has(key)) ids.set(key, ids.size + 1);
      return ids.get(key)!;
    },
  );
  source.bind(provider, () => ids);
  // The canvas numbers Lobster first, the background scene Inter first.
  for (const face of [...residentFonts.faces].reverse()) {
    const id = provider.internFont(face.family, face.weight, face.italic);
    source.install(id, id, face.bytes, {
      ...regular,
      ...(face.isFallback ? { isFallback: true } : {}),
    });
  }
  const fonts = createWorkerGeometryFonts();
  const session = createIsolatedGeometrySession();
  const measure = (owner: TextLayoutMetricsProvider | null) =>
    session.measure(REQUEST, {
      loadFonts: async (usages) =>
        fonts.prepare(
          structuredClone(
            (await captureNativeGeometryFonts(
              owner,
              usages,
              residentFonts,
              fonts.cursor(),
            ))!,
          ),
        ),
    });
  try {
    const canvas = boxesOf(await measure(provider));
    const canvasSource = fonts.cursor()!.source;
    // Each switch starts the worker's core again from that output's own replay.
    expect(boxesOf(await measure(null))).toEqual(canvas);
    expect(fonts.cursor()!.source).not.toBe(canvasSource);
    expect(boxesOf(await measure(provider))).toEqual(canvas);
    expect(fonts.cursor()!.source).toBe(canvasSource);
  } finally {
    session.dispose();
    fonts.dispose();
    source.dispose();
    core.teardown();
  }
}, 30_000);

it('replays only the current scene once the worker that held the log retires', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const scene = (family: string): SceneFonts => ({
    faces: [{ family, ...regular, hash: family, bytes }],
    missing: [],
  });
  const first = (await captureNativeGeometryFonts(null, [], scene('First')))!;
  releaseSceneGeometryFonts();
  const second = (await captureNativeGeometryFonts(
    null,
    [],
    scene('Second'),
    first.cursor,
  ))!;
  expect(second.cursor.source).not.toBe(first.cursor.source);
  expect(second.fromRevision).toBe(0);
  expect(second.installations).toHaveLength(1);
  expect(second.fontIds).toEqual(
    new Map([[fontTupleKey('Second', 400, false), 1]]),
  );
});
