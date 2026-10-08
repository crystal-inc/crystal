import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { WorkspaceDoc } from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import {
  createFontLoader,
  loadCachedFonts,
  registerFont,
  isBundledFont,
} from '@repo/renderer';
import { createPageCanvasSession } from '@repo/product/editor-engine';
import { installClientHost } from '@repo/product/platform';
import { __resetForMeasurement } from '@repo/product/testing';
import { FRAME_RECORD } from '../../src/host/render-core/nativeFrameCodec';
import {
  canvasMemoryWorkload,
  capturedFrameRecords,
  capturedMemoryResources,
  recordingCanvasMemoryHost,
  replayMemoryTransport,
} from './_canvasMemoryExperiment';

// Node's optional storage globals precede jsdom's standards-based Window APIs.
// Product persist resolves storage while importing, so adapt that I/O before it.
const storage = vi.hoisted(() => {
  const make = (): Storage => {
    const entries = new Map<string, string>();
    return {
      get length() {
        return entries.size;
      },
      key: (index) => [...entries.keys()][index] ?? null,
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => {
        entries.set(key, String(value));
      },
      removeItem: (key) => {
        entries.delete(key);
      },
      clear: () => {
        entries.clear();
      },
    };
  };
  const local = make();
  const session = make();
  const restore: (() => void)[] = [];
  for (const target of [globalThis, window])
    for (const [key, value] of [
      ['localStorage', local],
      ['sessionStorage', session],
    ] as const) {
      const original = Object.getOwnPropertyDescriptor(target, key);
      Object.defineProperty(target, key, { configurable: true, value });
      restore.push(() => {
        if (original) Object.defineProperty(target, key, original);
        else Reflect.deleteProperty(target, key);
      });
    }
  return { local, session, restore };
});

afterAll(() => {
  for (const restore of storage.restore.reverse()) restore();
});

// Native's package test command supplies this cwd; Vite DOM import.meta.url is HTTP.
const root = resolve(process.cwd(), '../..');
const disposers: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  storage.local.clear();
  storage.session.clear();
});

function sha(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Browser/clock gaps are I/O boundaries. No product or renderer module is mocked. */
function installSurfaceClock() {
  let id = 0;
  let now = 0;
  const queued = new Map<number, FrameRequestCallback>();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    queued.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (key: number) => queued.delete(key));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  return () => {
    const batch = [...queued.values()];
    queued.clear();
    now += 16;
    for (const callback of batch) callback(now);
  };
}

async function seed(document: WorkspaceDoc, pageId: string) {
  const page = document.getPage(pageId)!;
  const png = new Uint8Array(
    await readFile(
      resolve(root, 'packages/client/product/src/assets/img/bg.png'),
    ),
  );
  const font = new Uint8Array(
    await readFile(
      resolve(
        root,
        'packages/client/product/src/assets/fonts/InterVariable.ttf',
      ),
    ),
  );
  // Match the production bundled-font bootstrap's public registration options.
  // A cached binary alone has unknown subset coverage and requests metadata.
  await registerFont('Inter', font.slice().buffer, {
    weight: 400,
    italic: false,
    axes: { wght: 400 },
    bundled: true,
  });
  expect(isBundledFont('Inter', 400, false)).toBe(true);
  // Seed the real public loader/cache path with the bundled bytes at fetch I/O.
  // The Page's ordinary bootstrap can then take its cache-first path offline.
  const loader = createFontLoader({
    manifest: {
      version: 'memory-local-inter',
      entries: [
        {
          family: 'Inter',
          weights: [400],
          hasItalic: false,
          variable: false,
          urlType: 'binary',
          urlTemplate: 'fixture://actual-inter.ttf',
          approxBytes: font.length,
        },
      ],
    },
    fetcher: async () => font.slice().buffer,
  });
  await loader.ensureFontLoaded('Inter', 400, false);
  await vi.waitFor(async () => {
    const cached = await loadCachedFonts();
    expect(
      cached.some(
        (entry) =>
          entry.family === 'Inter' &&
          entry.weight === 400 &&
          sha(new Uint8Array(entry.ttf)) === sha(font),
      ),
    ).toBe(true);
  });
  loader.destroy();
  document.addImage('memory-bitmap', png);
  document.addFont({
    id: 'memory-inter',
    family: 'Inter',
    weight: 400,
    italic: false,
    bytes: font,
  });
  const rect = createNode('rect', {
    transform: { x: 16, y: 16, width: 96, height: 96 },
    effects: {
      effects: [
        {
          type: 'dropShadow',
          visible: true,
          radius: 8,
          color: { r: 0, g: 0, b: 0, a: 0.4 },
          offset: { x: 0, y: 4 },
        },
      ],
    },
  });
  const text = createNode(
    'text',
    { transform: { x: 140, y: 16, width: 300, height: 80 } },
    {
      content: {
        textContent:
          'CRY-272 text payload — geometry remains explicitly unmeasured',
      },
    },
  );
  if (text.components.text) text.components.text.autoResize = 'fixed';
  const image = createNode('image', {
    transform: { x: 16, y: 140, width: 128, height: 128 },
    image: { src: 'memory-bitmap', fit: 'cover' },
  });
  await document.ephemeral(() =>
    page.sceneGraph.batchUpdate(() => {
      for (const node of [rect, text, image])
        page.sceneGraph.addNode(node, null);
    }),
  );
  return { page, rect, pngSha: sha(png), fontSha: sha(font) };
}

function view(
  document: WorkspaceDoc,
  pageId: string,
  output: number,
  options: {
    factory?: Parameters<typeof recordingCanvasMemoryHost>[2];
    serviceMs?: number;
    record?: boolean;
  } = {},
) {
  const container = window.document.createElement('div');
  const canvas = window.document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 800;
  canvas.setPointerCapture = () => {};
  canvas.releasePointerCapture = () => {};
  canvas.hasPointerCapture = () => false;
  const rect = () => ({
    x: output * 800,
    y: 0,
    left: output * 800,
    top: 0,
    width: 800,
    height: 800,
    right: output * 800 + 800,
    bottom: 800,
    toJSON: () => ({}),
  });
  canvas.getBoundingClientRect = rect;
  container.getBoundingClientRect = rect;
  Object.defineProperties(container, {
    clientWidth: { value: 800 },
    clientHeight: { value: 800 },
  });
  container.append(canvas);
  window.document.body.append(container);
  const capture = recordingCanvasMemoryHost(
    `memory-output-${output}`,
    options.serviceMs,
    options.factory,
    options.record,
  );
  const owned = createPageCanvasSession(
    document,
    document.getPage(pageId)!,
    {
      viewId: `memory-view-${output}`,
      paneId: `memory-pane-${output}`,
      resource: { kind: 'canvas', key: `${document.id}/${pageId}` },
    },
    () => true,
  );
  const detach = owned.attach();
  owned.session.state.setViewport({ x: 0, y: 0, scale: 1 });
  const engine = owned.session.createRenderCoreEngine(capture.host, canvas);
  engine.init(container, owned.session.state, owned.session.presence);
  let live = true;
  const dispose = () => {
    if (!live) return;
    live = false;
    engine.destroy();
    detach();
    owned.close();
    capture.host.teardown();
    container.remove();
  };
  disposers.push(dispose);
  return { owned, capture, canvas, dispose };
}

const scenarioKinds = [
  'same-page',
  'different-pages',
  'different-documents',
] as const;
const memoryControls = [
  'single-base',
  'single-candidate',
  'single-candidate-instrument-off',
  'split-candidate',
] as const;
const baselineOnly = process.env.CRY272_TRANSPORT_BASELINE_ONLY === '1';
const enabledControls = baselineOnly ? [memoryControls[0]] : memoryControls;
// Each measured test contains ONE sample and retains the configured test
// timeout. Two warmup rounds and six measured rounds alternate control order.
interface FixtureCase {
  kind: (typeof scenarioKinds)[number];
  control: (typeof memoryControls)[number] | null;
  round: number;
}
const fixtureCases: readonly FixtureCase[] =
  process.env.CRY272_TRANSPORT_MODE === 'measure'
    ? Array.from({ length: 8 }, (_, index) => index - 2).flatMap((round) =>
        (round % 2 === 0
          ? enabledControls
          : [...enabledControls].reverse()
        ).flatMap((control) =>
          scenarioKinds.map((kind) => ({ kind, control, round })),
        ),
      )
    : scenarioKinds.map((kind) => ({ kind, control: null, round: 0 }));

it.each(fixtureCases)(
  process.env.CRY272_TRANSPORT_MODE === 'measure'
    ? 'captures $kind [$control, round $round] through the normal product/native host boundary'
    : 'captures $kind through real document/session/engine/native host and ordinary pointer input',
  async ({ kind, control: selectedControl, round: selectedRound }) => {
    const frame = installSurfaceClock();
    vi.stubGlobal('indexedDB', new IDBFactory());
    let networkAttempts = 0;
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        constructor() {
          networkAttempts++;
          throw new Error(
            'unexpected remote request in qualified offline canvas fixture',
          );
        }
      },
    );
    const unavailable = () => {
      throw new Error('capability outside canvas fixture');
    };
    disposers.push(
      installClientHost({
        navigation: {
          currentPath: () => '/',
          currentQuery: () => '',
          push: unavailable,
          back: unavailable,
          forward: unavailable,
          subscribe: unavailable,
        },
        files: { save: unavailable, pickFiles: unavailable },
        renderer: {
          kind: 'native',
          createHost: unavailable,
          // The cursor endpoint is I/O; the real CursorManager still chooses it.
          setCanvasCursor: (cursor) => {
            document.documentElement.style.cursor = cursor;
          },
        },
        detachedRenderer: { createSession: unavailable },
        configureViewport: unavailable,
        sessionCarrier: { kind: 'cookie' },
      }),
    );
    __resetForMeasurement();
    const stylesheetPath = createRequire(
      resolve(root, 'apps/native/package.json'),
    ).resolve('@repo/product/styles.css');
    const stylesheet = await readFile(stylesheetPath, 'utf8');
    const selection = stylesheet.match(/--selection:\s*([^;]+);/)?.[1];
    if (!selection)
      throw new Error('published product stylesheet lacks selection token');
    const previous =
      document.documentElement.style.getPropertyValue('--selection');
    document.documentElement.style.setProperty('--selection', selection);
    disposers.push(() => {
      if (previous)
        document.documentElement.style.setProperty('--selection', previous);
      else document.documentElement.style.removeProperty('--selection');
    });
    const left = await WorkspaceDoc.createEphemeral({
      workspaceId: `memory-${kind}-left`,
      workspaceName: 'Memory left',
      clientId: 1,
    });
    disposers.push(() => left.destroy());
    const firstId = left.getPages()[0]!.id;
    const first = await seed(left, firstId);
    const right =
      kind === 'different-documents'
        ? await WorkspaceDoc.createEphemeral({
            workspaceId: `memory-${kind}-right`,
            workspaceName: 'Memory right',
            clientId: 2,
          })
        : left;
    if (right !== left) disposers.push(() => right.destroy());
    const secondId =
      kind === 'same-page'
        ? firstId
        : kind === 'different-pages'
          ? right.addPage('Other Page', { id: 'memory-other-page' })
          : right.getPages()[0]!.id;
    if (kind !== 'same-page') await seed(right, secondId);
    const views = [view(left, firstId, 0), view(right, secondId, 1)];
    frame();
    await Promise.all(views.map((v) => v.capture.idle()));
    frame();
    const user = userEvent.setup();
    await user.pointer([
      {
        target: views[0]!.canvas,
        coords: { clientX: 64, clientY: 64 },
        keys: '[MouseLeft>]',
      },
      {
        target: views[0]!.canvas,
        coords: { clientX: 64, clientY: 64 },
        keys: '[/MouseLeft]',
      },
    ]);
    frame();
    await Promise.all(views.map((v) => v.capture.idle()));
    expect(views[0]!.owned.session.state.getSelection().targets.size).toBe(1);
    expect(views[1]!.owned.session.state.getSelection().targets.size).toBe(0);
    expect(first.page.sceneGraph.getNode(first.rect.id)).not.toBeNull();
    expect(networkAttempts).toBe(0);

    const output =
      process.env.CRY272_TRANSPORT_MODE === 'measure'
        ? resolve(
            root,
            '.superpowers/cry272/fixtures',
            kind,
            'transport-samples',
            process.env.CRY272_TRANSPORT_BATCH_ID ??
              (baselineOnly ? 'baseline-calibration' : 'matched-comparison'),
            String(selectedRound),
            String(selectedControl),
          )
        : resolve(root, '.superpowers/cry272/fixtures', kind);
    const captured = [];
    for (const [index, v] of views.entries()) {
      const records = capturedFrameRecords(v.capture.calls);
      const deltas = records.filter(
        (record) => record.tag === FRAME_RECORD.APPLY_DELTAS,
      );
      expect(deltas.length).toBeGreaterThan(0);
      const resources = capturedMemoryResources(v.capture.calls);
      const assets = resources.filter(
        (resource) => resource.command === 'register_asset',
      );
      const fonts = resources.filter(
        (resource) => resource.command === 'register_font',
      );
      expect(assets.length).toBeGreaterThan(0);
      expect(fonts.some((font) => sha(font.bytes) === first.fontSha)).toBe(
        true,
      );
      expect(v.capture.host.readFrameMetrics!().vramRetainedEst).toBeNull();
      // Capture source fixtures only; no pixel/layout/GPU authority is supplied.
      if (process.env.CRY272_CAPTURE_FIXTURES === '1') {
        await mkdir(output, { recursive: true });
        for (const [n, delta] of deltas.entries())
          await writeFile(
            resolve(output, `output-${index}-delta-${n}.bin`),
            delta.bytes,
          );
        for (const [n, asset] of assets.entries())
          await writeFile(
            resolve(output, `output-${index}-asset-${n}.bin`),
            asset.bytes,
          );
        for (const [n, font] of fonts.entries())
          await writeFile(
            resolve(output, `output-${index}-font-${n}.bin`),
            font.bytes,
          );
      }
      captured.push({
        output: index,
        document: index === 0 ? left.id : right.id,
        page: index === 0 ? firstId : secondId,
        capture_revision: process.env.CRY272_CAPTURE_SOURCE_DIGEST ?? null,
        deltas: deltas.map((d, n) => ({
          path: `output-${index}-delta-${n}.bin`,
          bytes: d.bytes.length,
          sha256: sha(d.bytes),
        })),
        assets: assets.map((asset, n) => ({
          id: asset.header[0],
          rgba_size: null,
          data: {
            path: `output-${index}-asset-${n}.bin`,
            sha256: sha(asset.bytes),
          },
        })),
        fonts: fonts.map((font, n) => ({
          family: font.header[0],
          face: font.header[1],
          weight: font.header[2],
          style: font.header[3],
          flags: font.header[4],
          data: {
            path: `output-${index}-font-${n}.bin`,
            sha256: sha(font.bytes),
          },
        })),
        textMeasurement: 'unready; source payload only',
        final_rgba: null,
        nativePresentation: null,
        gpuAllocation: null,
        resident: null,
        reclaim: null,
      });
    }
    if (process.env.CRY272_CAPTURE_FIXTURES === '1')
      await writeFile(
        resolve(output, 'source-capture.json'),
        JSON.stringify(
          {
            kind,
            provenance:
              'WorkspaceDoc + public Page session + normal engine + native I/O boundary',
            pngSha: first.pngSha,
            fontSha: first.fontSha,
            outputs: captured,
            dpr: window.devicePixelRatio,
            surfaceCss: { width: 800, height: 800 },
            host: 'real TypeScript Tauri adapter; controlled I/O replies',
            buildProfile: 'Vitest development; no native build',
            serviceMs: 0,
            baseRevision: process.env.CRY272_CAPTURE_REVISION ?? null,
            workingSourceDigest:
              process.env.CRY272_CAPTURE_SOURCE_DIGEST ?? null,
            workload: canvasMemoryWorkload(2),
            nativeBaselineAcceptance: null,
            nativeRecipeStatus:
              'unqualified: final_rgba, native baseline acceptance, device, cap/minimum/demand calibration and current Rust build are absent',
          },
          null,
          2,
        ),
      );

    const mode = process.env.CRY272_TRANSPORT_MODE;
    if (mode !== undefined) {
      if (mode !== 'qualify' && mode !== 'measure')
        throw new Error('unknown transport experiment mode');
      // The generated control module is built from the immutable BASE public
      // host closure; it has its own source/hash manifest and no feature mock.
      const baseline = await import(
        /* @vite-ignore */ `${root}/.superpowers/cry272/base-host.mjs`
      );
      if (typeof baseline.createTauriRenderCoreHost !== 'function')
        throw new Error('BASE public host factory absent');
      for (const v of views) v.dispose();
      const measured = mode === 'measure';
      if (measured && selectedControl === null)
        throw new Error('measurement control absent');
      const warmups = measured ? 2 : 0;
      const repeats = measured ? 6 : 1;
      const results = [];
      // Alternating control order is declared before measurements. The common
      // baseline acceptance is exact final geometry/resources, never pixels.
      for (const round of measured ? [selectedRound] : [0])
        for (const control of measured ? [selectedControl] : enabledControls) {
          const count = control === 'split-candidate' ? 2 : 1;
          const current = Array.from({ length: count }, (_, index) =>
            view(
              index === 0 ? left : right,
              index === 0 ? firstId : secondId,
              index,
              {
                factory:
                  control === 'single-base'
                    ? baseline.createTauriRenderCoreHost
                    : undefined,
                serviceMs: 4,
                record: control !== 'single-candidate-instrument-off',
              },
            ),
          );
          frame();
          await Promise.all(current.map((v) => v.capture.idle()));
          const resources = current.map((v) =>
            capturedMemoryResources([...v.capture.finalCalls.values()]),
          );
          expect(
            resources.every((items) =>
              items.some((item) => item.command === 'register_asset'),
            ),
          ).toBe(true);
          const steps = canvasMemoryWorkload(count);
          const replay = await replayMemoryTransport(
            current.map((v) => v.capture),
            steps,
            resources,
            measured,
          );
          const final = steps.at(-1)!;
          for (const [index, v] of current.entries()) {
            const geometry = final.geometry[index]!;
            expect(v.capture.finalCalls.get('resize_surface')?.args).toEqual({
              width: geometry.width,
              height: geometry.height,
            });
            expect(
              v.capture.finalCalls.get('set_canvas_output_rect')?.args,
            ).toEqual({
              rect: {
                x: index === 0 ? 0 : final.geometry[0]!.width,
                y: 0,
                width: geometry.width,
                height: geometry.height,
                dpr: 1,
                viewportWidth: 1200,
                viewportHeight: 800,
              },
            });
            expect(v.capture.finalCalls.get('set_canvas_active')?.args).toEqual(
              { active: true },
            );
            const record = capturedFrameRecords([
              ...v.capture.finalCalls.values(),
            ])
              .filter((r) => r.tag === FRAME_RECORD.SET_VIEWPORT)
              .at(-1);
            if (!record)
              throw new Error('final viewport absent at public I/O boundary');
            const values = new DataView(
              record.bytes.buffer,
              record.bytes.byteOffset,
              record.bytes.byteLength,
            );
            expect(
              Array.from({ length: 6 }, (_, i) =>
                values.getFloat32(i * 4, true),
              ),
            ).toEqual([
              geometry.x,
              geometry.y,
              geometry.scale,
              geometry.width,
              geometry.height,
              1,
            ]);
          }
          results.push({
            round,
            warmup: round < 0,
            control,
            outputs: count,
            instrumented: control !== 'single-candidate-instrument-off',
            syntheticIoServiceMs: 4,
            replay,
            calls: current.map((v) =>
              measured
                ? v.capture.calls.map((call) => ({
                    ...call,
                    args:
                      call.args instanceof Uint8Array
                        ? {
                            wireSha256: sha(call.args),
                            bytes: call.args.length,
                            // Preserve frame wires exactly. Registered source bodies already
                            // have immutable files; avoid duplicating each large TTF per call.
                            frameBase64:
                              call.command === 'frame_commit'
                                ? Buffer.from(call.args).toString('base64')
                                : null,
                            resources: capturedMemoryResources([call]).map(
                              (resource) => ({
                                header: resource.header,
                                bodySha256: sha(resource.bytes),
                                bytes: resource.bytes.length,
                              }),
                            ),
                          }
                        : call.args,
                  }))
                : null,
            ),
            queueTimings: current.map((v) =>
              measured && control !== 'single-candidate-instrument-off'
                ? v.capture.timings
                : null,
            ),
            finalCorrect: true,
            canonicalDoc: left.id,
            page: firstId,
            nativeInputLatency: null,
            displayCadence: null,
            contextBytes: null,
            deviceResident: null,
            pinned: null,
            inFlight: null,
            reclaimed: null,
          });
          for (const v of current) v.dispose();
          expect(first.page.sceneGraph.getNode(first.rect.id)).not.toBeNull();
          expect(networkAttempts).toBe(0);
        }
      await mkdir(output, { recursive: true });
      await writeFile(
        resolve(output, `transport-${mode}.json`),
        JSON.stringify(
          {
            kind,
            mode,
            warmups,
            repeats,
            sourceDigest: process.env.CRY272_CAPTURE_SOURCE_DIGEST ?? null,
            baseline:
              'immutable BASE public host closure; common current normal product/doc/session engine',
            endpoint:
              'public host producer dispatch and controlled I/O reply; excludes native/backend/display',
            acceptance:
              'qualified offline scene membership; exact final positive geometry/camera/resources',
            buildProfile: 'Vitest development',
            dpr: 1,
            pngSha: first.pngSha,
            fontSha: first.fontSha,
            workload: canvasMemoryWorkload(2),
            results,
          },
          null,
          2,
        ),
      );
    }
  },
);
