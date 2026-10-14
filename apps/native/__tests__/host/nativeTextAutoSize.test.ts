/**
 * Native text autosizing with the production WASM artifact and geometry system.
 * Node supplies `wasmBinary` because this web-targeted module cannot fetch it.
 */
import { describe, it, expect, beforeAll, afterEach, afterAll } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createNode,
  hydrateTextFragment,
  textSchema,
} from '@repo/engine/nodes';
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

const DIST = resolve(process.cwd(), '../../packages/render-core/dist');
const GLUE = resolve(DIST, 'render_core.js');
const BINARY = resolve(DIST, 'render_core.wasm');

/** The test requires the WASM artifact produced by native's pretest step. */
const MISSING_ARTIFACT = `no render-core wasm artifact at ${DIST}. This test measures with the REAL module, so it cannot run without one. Run \`pnpm --filter native prepare:wasm\` (\`pnpm --filter native test\` does it for you via pretest).`;

function requireArtifact(): void {
  if (!existsSync(GLUE) || !existsSync(BINARY)) {
    throw new Error(MISSING_ARTIFACT);
  }
}

async function loadRealMeasurementModule(): Promise<RenderCoreTextMeasurementExports> {
  const factory = (await import(pathToFileURL(GLUE).href)).default as (
    arg?: Record<string, unknown>,
  ) => Promise<RenderCoreTextMeasurementExports>;
  return factory({ wasmBinary: readFileSync(BINARY) });
}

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

/** Bind the host transport to the live serializer's font-id space. */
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

const geometrySystems: SceneGeometrySystem[] = [];
function sizeOnce(graph: SceneGraph): LocalScene {
  const localScene = new LocalScene(graph);
  const system = new SceneGeometrySystem();
  system.init({
    localScene,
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
  geometrySystems.push(system);
  return localScene;
}

describe('a click-created text node sizes on the native host', () => {
  let measurement: NativeTextMeasurementCore;
  let host: ReturnType<typeof createTauriRenderCoreHost>;

  beforeAll(async () => {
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
  afterEach(() => {
    setActiveTextLayoutMetricsProvider(null);
    for (const system of geometrySystems.splice(0)) system.destroy();
  });
  afterAll(() => host.teardown());

  it('grows a 0 × 0 seeded node to a real line box on its first frame', () => {
    const graph = createStandaloneSceneGraph();
    const id = textNode(graph, 'Hello', { width: 0, height: 0 });
    installFrom(host, graph);

    const localScene = sizeOnce(graph);
    for (const node of graph.getAllNodes().values())
      expect(node.components.transform).toMatchObject({ width: 0, height: 0 });

    const { width, height } =
      localScene.getEffectiveNode(id)!.components.transform;
    expect(
      { width, height },
      'the defect was a box that never moved off its 0 × 0 seed',
    ).not.toEqual({ width: 0, height: 0 });
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
    // Keep this an implementation-independent line-box sanity check.
    expect(height).toBeGreaterThan(8);
    expect(height).toBeLessThan(64);
    expect(width).toBeGreaterThan(height);
  });

  it('gives an empty click-created node its style’s line box, not zero height', () => {
    const graph = createStandaloneSceneGraph();
    const id = textNode(graph, '', { width: 0, height: 0 });
    installFrom(host, graph);

    const localScene = sizeOnce(graph);
    for (const node of graph.getAllNodes().values())
      expect(node.components.transform).toMatchObject({ width: 0, height: 0 });

    const { height } = localScene.getEffectiveNode(id)!.components.transform;
    expect(
      height,
      'an empty paragraph still occupies the line box its style implies',
    ).toBeGreaterThan(0);
  });

  it('measures content rather than returning a constant', () => {
    const graph = createStandaloneSceneGraph();
    const short = textNode(graph, 'i', { width: 0, height: 0 });
    const long = textNode(graph, 'The quick brown fox jumps', {
      width: 0,
      height: 0,
    });
    installFrom(host, graph);

    const localScene = sizeOnce(graph);
    for (const node of graph.getAllNodes().values())
      expect(node.components.transform).toMatchObject({ width: 0, height: 0 });

    const shortWidth =
      localScene.getEffectiveNode(short)!.components.transform.width;
    const longWidth =
      localScene.getEffectiveNode(long)!.components.transform.width;
    expect(longWidth).toBeGreaterThan(shortWidth);
  });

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

    const localScene = sizeOnce(graph);
    for (const node of graph.getAllNodes().values())
      expect(node.components.transform).toMatchObject({ width: 0, height: 0 });

    expect(
      localScene.getEffectiveNode(id)!.components.transform.height,
    ).toBeGreaterThan(0);
    deadHost.teardown();
  });
});
