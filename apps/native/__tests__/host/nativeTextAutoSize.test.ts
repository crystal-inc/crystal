/**
 * THE DEFECT, END TO END: a click-created text node sizes on the native host.
 *
 * Everything here is real except the window. The wasm module is the artifact
 * `prepare:wasm` builds and the native webview loads; the measurement is
 * render-core's own SkParagraph layout against its bundled Inter; the provider
 * is built the way `installTextLayoutMetricsProvider` builds it, over the
 * transport the native host publishes; and the sizing runs through
 * `SceneGeometrySystem`, the same system the canvas drives every frame.
 *
 * What that pins is the exact chain the defect ran down. `CreationHandler` seeds
 * a text-box click at `0 × 0`, and the degenerate-node sweep deliberately
 * exempts text because text is content-driven — so the box is whatever Scene
 * Geometry writes, and nothing marks the node dirty again if it writes nothing.
 * Scene Geometry writes nothing when there is no `TextLayoutMetricsProvider`,
 * and there was none on native, because the provider is installed only when the
 * host exposes a SYNCHRONOUS `textLayoutMetrics` and the IPC host exposed none.
 * A node created that way stayed `0 × 0` permanently.
 *
 * So the assertions below are deliberately about a `0 × 0` node becoming a real
 * line box, not about any particular font metric: the failure was a box that
 * never moved.
 *
 * The wasm binary is handed to the emscripten factory directly (`wasmBinary`)
 * because the module is built for `-sENVIRONMENT=web` and cannot fetch itself
 * under Node. That substitutes the BYTE DELIVERY only — the compiled module,
 * its font store and its layout are the ones that ship.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createNode, hydrateTextFragment, textSchema } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { LocalScene, type SceneGraph } from '@repo/engine/scene';
import { SceneGeometrySystem } from '@repo/renderer';
import { DeltaSerializerV2 } from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import { createTextLayoutMetricsChannel } from '@repo/renderer/render-core/readback/TextLayoutMetricsChannel';
import { setActiveTextLayoutMetricsProvider } from '@repo/renderer/text-metrics';
import {
  createNativeTextMeasurementCore,
  type NativeTextMeasurementCore,
  type RenderCoreTextMeasurementExports,
} from '../../src/host/render-core/textMeasurementCore';
import {
  createTauriRenderCoreHost,
  type TauriInvoke,
} from '../../src/host/tauriRenderCoreHost';

const DIST = resolve(
  process.cwd(),
  '../../packages/render-core/dist',
);
const GLUE = resolve(DIST, 'render_core.js');
const BINARY = resolve(DIST, 'render_core.wasm');

/**
 * The wasm artifact is a BUILD INPUT of this test, not an optional extra.
 *
 * It is gitignored, so it must be built — which `pretest:macos` / `pretest:ios`
 * do by running `prepare:wasm` before vitest. This file therefore FAILS rather
 * than skips when it is missing.
 *
 * That is deliberate and it replaces a `describe.skipIf`. This is the only
 * end-to-end proof that native text sizes at all; a skip meant that on any
 * machine without the artifact — CI included — the proof evaporated behind a
 * green tick, which reads as coverage while protecting nothing. A test that can
 * silently protect nothing is worse than no test.
 */
const MISSING_ARTIFACT = `no render-core wasm artifact at ${DIST}. This test measures with the REAL module, so it cannot run without one. Run \`pnpm --filter native prepare:wasm\` (\`pnpm --filter native test\` does it for you via pretest).`;

function requireArtifact(): void {
  if (!existsSync(GLUE) || !existsSync(BINARY)) {
    throw new Error(MISSING_ARTIFACT);
  }
}

/** The real module, with only its byte delivery substituted. */
async function loadRealMeasurementModule(): Promise<RenderCoreTextMeasurementExports> {
  const factory = (await import(pathToFileURL(GLUE).href)).default as (
    arg?: Record<string, unknown>,
  ) => Promise<RenderCoreTextMeasurementExports>;
  return factory({ wasmBinary: readFileSync(BINARY) });
}

/** A text node with `text` content, exactly as the editor materializes one. */
function textNode(
  graph: SceneGraph,
  content: string,
  box: { width: number; height: number },
): string {
  const node = createNode('text', {
    transform: { x: 0, y: 0, ...box, rotation: 0 },
  });
  graph.addNode(node);
  graph.updateComponent(node.id, 'text', { autoResize: 'auto-both' });
  hydrateTextFragment(
    graph.getNode(node.id)!.components.text!.doc,
    textSchema.nodes
      .doc!.create(null, [
        textSchema.nodes.paragraph!.create(
          null,
          content ? [textSchema.text(content)] : [],
        ),
      ])
      .toJSON(),
  );
  return node.id;
}

/**
 * Install the provider the way production does: the host's transport, bound to
 * the live serializer's font-id space. This is the body of
 * `installTextLayoutMetricsProvider`, which is internal to `@repo/renderer` — so
 * the two lines are restated here rather than the seam being widened for a test.
 */
function installFrom(
  host: { textLayoutMetrics?: NonNullable<unknown> },
  graph: SceneGraph,
): DeltaSerializerV2 {
  const transport = (
    host as {
      textLayoutMetrics?: (
        document: Uint8Array,
        boxWidth: number,
        boxHeight: number,
        revision: number,
      ) => Uint8Array | null;
    }
  ).textLayoutMetrics;
  expect(
    transport,
    'the native host must publish a synchronous measurement transport — without it Scene Geometry installs no provider and text never sizes',
  ).toBeTypeOf('function');
  const serializer = new DeltaSerializerV2(
    graph,
    new LocalScene(graph),
    undefined,
    () => {},
  );
  setActiveTextLayoutMetricsProvider(
    createTextLayoutMetricsChannel(
      (document, boxWidth, boxHeight, revision) =>
        transport!(document, boxWidth, boxHeight, revision),
      (family, weight, italic) =>
        serializer.resolveFontId(family, weight, italic),
    ),
  );
  return serializer;
}

/** Run the geometry system over `graph`, the way the canvas does each frame. */
function sizeOnce(graph: SceneGraph): void {
  const system = new SceneGeometrySystem();
  system.init({
    state: {
      getGraph: () => graph,
      commitEphemeral: (fn: () => void) => fn(),
      commit: () => Promise.resolve(),
      getEditingState: () => ({
        nodeId: null,
        cursorPos: 0,
        selectionStart: null,
        selectionEnd: null,
      }),
      getCreationProperties: () => null,
    },
  } as never);
  system.update();
}

describe(
  'a click-created text node sizes on the native host',
  () => {
    let measurement: NativeTextMeasurementCore;
    let host: ReturnType<typeof createTauriRenderCoreHost>;

    beforeAll(async () => {
      // A missing artifact fails HERE — loudly, with the command that fixes it
      // — rather than skipping the suite. See `MISSING_ARTIFACT` above.
      requireArtifact();
      measurement = createNativeTextMeasurementCore(loadRealMeasurementModule);
      host = createTauriRenderCoreHost({
        invoke: (() => Promise.resolve(0)) as TauriInvoke,
        textMeasurement: measurement,
      });
      await host.whenReady();
    });

    // The provider seam is module-level; leaking one into a sibling file would
    // make a later test measure through a torn-down wasm module.
    afterEach(() => setActiveTextLayoutMetricsProvider(null));

    /** THE regression. A `0 × 0` seed must not survive its first projection. */
    it('grows a 0 × 0 seeded node to a real line box on its first frame', () => {
      const graph = createStandaloneSceneGraph();
      const id = textNode(graph, 'Hello', { width: 0, height: 0 });
      installFrom(host, graph);

      sizeOnce(graph);

      const { width, height } = graph.getNode(id)!.components.transform;
      expect(
        { width, height },
        'the defect was a box that never moved off its 0 × 0 seed',
      ).not.toEqual({ width: 0, height: 0 });
      expect(width).toBeGreaterThan(0);
      expect(height).toBeGreaterThan(0);
      // Inter at the default 16px sits well inside these bounds; the point is a
      // plausible LINE BOX rather than a specific advance, which the Rust
      // corpora already pin.
      expect(height).toBeGreaterThan(8);
      expect(height).toBeLessThan(64);
      expect(width).toBeGreaterThan(height);
    });

    /**
     * An EMPTY document is the actual first frame of a click-create — the node
     * exists before a character is typed — and it is the case a measurement can
     * most easily answer "nothing" to.
     */
    it('gives an empty click-created node its style’s line box, not zero height', () => {
      const graph = createStandaloneSceneGraph();
      const id = textNode(graph, '', { width: 0, height: 0 });
      installFrom(host, graph);

      sizeOnce(graph);

      const { height } = graph.getNode(id)!.components.transform;
      expect(
        height,
        'an empty paragraph still occupies the line box its style implies',
      ).toBeGreaterThan(0);
    });

    /** Longer content must measure LARGER — proof a real layout ran. */
    it('measures content rather than returning a constant', () => {
      const graph = createStandaloneSceneGraph();
      const short = textNode(graph, 'i', { width: 0, height: 0 });
      const long = textNode(graph, 'The quick brown fox jumps', {
        width: 0,
        height: 0,
      });
      installFrom(host, graph);

      sizeOnce(graph);

      const shortWidth = graph.getNode(short)!.components.transform.width;
      const longWidth = graph.getNode(long)!.components.transform.width;
      expect(longWidth).toBeGreaterThan(shortWidth);
    });

    /**
     * The same measurement, from the host that also has to survive its paint
     * transport dying. Text sizing must not be collateral damage.
     */
    it('keeps sizing text after the paint transport has died', async () => {
      const dying = createNativeTextMeasurementCore(loadRealMeasurementModule);
      const deadHost = createTauriRenderCoreHost({
        invoke: (() => Promise.reject(new Error('ipc gone'))) as TauriInvoke,
        textMeasurement: dying,
        onHostDead: () => {},
      });
      await deadHost.whenReady();
      deadHost.resizeSurface?.(1, 1);
      await new Promise((r) => setTimeout(r, 0));

      const graph = createStandaloneSceneGraph();
      const id = textNode(graph, 'Hello', { width: 0, height: 0 });
      installFrom(deadHost, graph);

      sizeOnce(graph);

      expect(
        graph.getNode(id)!.components.transform.height,
      ).toBeGreaterThan(0);
      deadHost.teardown();
    });
  },
);
