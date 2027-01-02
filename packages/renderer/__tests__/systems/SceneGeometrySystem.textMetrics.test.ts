import { installDevTrace } from '@repo/shared';
import { geometryTestScene } from './_geometryTestScene';
/**
 * Scene Geometry sizes text from canonical current-payload metrics.
 *
 * Everything here goes through a {@link FixtureTextLayoutMetricsProvider}
 * installed at the same seam production installs render-core's provider at, so
 * these tests pin the POLICY (which measured number each resize mode is
 * allowed to take, when a measurement is taken at all, and what happens when
 * the answer cannot be trusted) without pinning any particular font's advance.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  textSchema,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { drainNodeChanges } from '../_nodeChanges';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import {
  materializeSceneGeometry,
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  SceneGeometryProjection,
  SceneGeometrySystem,
} from '../../src/systems/SceneGeometryProjection';
import {
  graphGeometryRead,
  writeGeometryPlan,
} from '../../src/systems/sceneGeometry/readPlan';
import {
  clearTextIntrinsicMetricsCache,
  measureTextIntrinsic,
  textBoxFromMetrics,
} from '../../src/systems/sceneGeometry/textIntrinsicSize';
import { createTextLayoutMetricsRequest } from '../../src/text-metrics/createTextLayoutMetricsRequest';
import {
  setActiveTextLayoutMetricsProvider,
  TextLayoutMetricsError,
} from '../../src/text-metrics';
// From the module rather than the barrel: a test double has no business on the
// package's public surface.
import { FixtureTextLayoutMetricsProvider } from '../text-metrics/FixtureTextLayoutMetricsProvider';
import type {
  TextLayoutMetrics,
  TextLayoutMetricsProvider,
  TextLayoutMetricsRequest,
} from '../../src/text-metrics/types';
import type { CanvasStateProvider } from '../../src/types';

// ---------------------------------------------------------------------------
// The one canonical result every mode-policy assertion is measured against.
// Fractional on purpose: nothing downstream may round it.
// ---------------------------------------------------------------------------

const CANONICAL: TextLayoutMetrics = Object.freeze({
  revision: 0,
  logicalSize: Object.freeze({ width: 129.25, height: 121.5 }),
  firstLine: Object.freeze({ blockSize: 121.5, baselineFromTop: 97.2 }),
});

type AutoResize = 'fixed' | 'auto-height' | 'auto-width' | 'auto-both';

function paragraphJSON(text: string): object {
  return textSchema.nodes
    .doc!.create(null, [
      textSchema.nodes.paragraph!.create(
        null,
        text ? [textSchema.text(text)] : [],
      ),
    ])
    .toJSON();
}

function multiParagraphJSON(lines: readonly string[]): object {
  return textSchema.nodes
    .doc!.create(
      null,
      lines.map((line) =>
        textSchema.nodes.paragraph!.create(
          null,
          line ? [textSchema.text(line)] : [],
        ),
      ),
    )
    .toJSON();
}

function writeContent(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  nodeId: string,
  json: object,
): void {
  const fragment =
    geometryTestScene(graph).getEffectiveNode(nodeId)!.components.text!.doc;
  while (fragment.length > 0) fragment.delete(0);
  prosemirrorJSONToYXmlFragment(textSchema, json, fragment);
}

function makeContext(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  editing: {
    readonly nodeId: string;
    readonly defaults: TextCreationProperties;
  } | null = null,
) {
  const commitEphemeralMock = vi.fn((fn: () => void) => fn());
  const commitMock = vi.fn(() => Promise.resolve());
  const state = {
    getGraph: () => graph,
    commitEphemeral: commitEphemeralMock,
    commit: commitMock,
    getEditingState: () => ({
      nodeId: editing?.nodeId ?? null,
      cursorPos: 0,
      selectionStart: null,
      selectionEnd: null,
    }),
    getCreationProperties: ((type) =>
      type === 'text'
        ? (editing?.defaults ?? DEFAULT_TEXT_CREATION_PROPERTIES)
        : null) as CanvasStateProvider['getCreationProperties'],
  };
  return { state, commitEphemeralMock, commitMock };
}

/**
 * A provider that answers EVERY request with the same measurement, echoing the
 * revision it was asked about. Used where a test cares about the box that comes
 * out rather than about which revision produced it.
 */
function constantProvider(
  metrics: Omit<TextLayoutMetrics, 'revision'>,
): TextLayoutMetricsProvider & {
  readonly requests: TextLayoutMetricsRequest[];
} {
  const requests: TextLayoutMetricsRequest[] = [];
  return {
    requests,
    internFont: () => 0,
    measureText: (request) => {
      requests.push(request);
      return { ...metrics, revision: request.revision };
    },
  };
}

function install(provider: TextLayoutMetricsProvider): void {
  clearTextIntrinsicMetricsCache(provider);
  setActiveTextLayoutMetricsProvider(provider);
}

afterEach(() => {
  setActiveTextLayoutMetricsProvider(null);
});

function addTextToGraph(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  mode: AutoResize,
  box: { readonly width: number; readonly height: number },
  json = paragraphJSON('Hello'),
): string {
  const node = createNode('text', {
    transform: {
      x: 0,
      y: 0,
      width: box.width,
      height: box.height,
      rotation: 0,
    },
  });
  graph.addNode(node);
  graph.updateComponent(node.id, 'text', { autoResize: mode });
  writeContent(graph, node.id, json);
  return node.id;
}

function textGraph(
  mode: AutoResize,
  box: { readonly width: number; readonly height: number },
  json = paragraphJSON('Hello'),
) {
  const graph = createStandaloneSceneGraph();
  return { graph, nodeId: addTextToGraph(graph, mode, box, json) };
}

/**
 * The box the projection DECIDED on: the plan `SceneGeometryProjection`
 * produces, before it is ever written to the graph.
 *
 * For an axis a mode OWNS this is already the value `textBoxFromMetrics`
 * computed, INCLUDING its ceil: the lower-bound guarantee has to survive
 * being read back off the plan, not just off final storage, or a test could
 * pass by accident when the two happen to agree. `SceneGraph` separately
 * snaps every stored transform to whole pixels for every node type but the
 * polylines (`normalizeTransformForWrite`), the "existing transform/storage
 * boundary" invariant 12 exempts, but for a content-owned axis that boundary
 * now receives an integer and has nothing left to do.
 */
function sizeAfter(
  mode: AutoResize,
  options: {
    readonly width: number;
    readonly height: number;
    readonly provider: TextLayoutMetricsProvider;
    readonly text?: string;
  },
): { width: number; height: number } {
  const { graph, nodeId } = textGraph(
    mode,
    { width: options.width, height: options.height },
    paragraphJSON(options.text ?? 'Hello'),
  );
  install(options.provider);
  const projected = new SceneGeometryProjection().project(
    graphGeometryRead(graph),
  );
  const planned = projected.patches.get(nodeId)?.transform;
  const stored =
    geometryTestScene(graph).getEffectiveNode(nodeId)!.components.transform;
  return {
    width: planned?.width ?? stored.width,
    height: planned?.height ?? stored.height,
  };
}

describe('text intrinsic sizing: resize-mode policy', () => {
  it('gives each mode exactly the measured numbers it owns', () => {
    const box = { width: 300, height: 80 };
    const measured = () =>
      constantProvider({
        logicalSize: CANONICAL.logicalSize,
        firstLine: CANONICAL.firstLine,
      });

    // CANONICAL measures 129.25 x 121.5: every axis a mode owns is ceiled
    // (130 x 122), never rounded to nearest or left fractional.
    expect(sizeAfter('auto-both', { ...box, provider: measured() })).toEqual({
      width: 130,
      height: 122,
    });
    expect(sizeAfter('auto-height', { ...box, provider: measured() })).toEqual({
      width: 300,
      height: 122,
    });
    expect(sizeAfter('auto-width', { ...box, provider: measured() })).toEqual({
      width: 130,
      height: 122,
    });
    expect(sizeAfter('fixed', { ...box, provider: measured() })).toEqual({
      width: 300,
      height: 80,
    });
  });

  it('leaves an already-integral measurement untouched', () => {
    // Ceiling a value that is already a whole pixel must not grow it further.
    const { width, height } = sizeAfter('auto-both', {
      width: 300,
      height: 80,
      provider: constantProvider({
        logicalSize: { width: 130, height: 120 },
        firstLine: { blockSize: 120, baselineFromTop: 96 },
      }),
    });
    expect(width).toBe(130);
    expect(height).toBe(120);
  });

  it('keeps auto-width on ONE line even when the document has three', () => {
    // The label mode. Taking the full measured height here would silently turn
    // it into auto-both, which the product already has under its own name.
    const { graph, nodeId } = textGraph(
      'auto-width',
      { width: 1, height: 1 },
      multiParagraphJSON(['A', 'B', 'C']),
    );
    install(
      constantProvider({
        logicalSize: { width: 129.25, height: 364.5 },
        firstLine: { blockSize: 121.5, baselineFromTop: 97.2 },
      }),
    );
    const projected = new SceneGeometryProjection().project(
      graphGeometryRead(graph),
    );

    expect(projected.patches.get(nodeId)?.transform).toMatchObject({
      width: 130,
      height: 122,
    });
  });

  it('privately sizes all eligible authored boxes and reuses their settled measurements', () => {
    const graph = createStandaloneSceneGraph();
    const both = addTextToGraph(
      graph,
      'auto-both',
      { width: 137, height: 41 },
      multiParagraphJSON(['Line A', '', 'Line B']),
    );
    const heightOnly = addTextToGraph(
      graph,
      'auto-height',
      { width: 80, height: 1 },
      multiParagraphJSON(['The quick brown fox', 'jumps over the dog']),
    );
    const singleLine = addTextToGraph(
      graph,
      'auto-width',
      { width: 1, height: 1 },
      multiParagraphJSON(['Line one', 'Line two', 'Line three']),
    );
    const emptyBoth = addTextToGraph(
      graph,
      'auto-both',
      { width: 0, height: 0 },
      paragraphJSON(''),
    );
    const emptyHeight = addTextToGraph(
      graph,
      'auto-height',
      { width: 100, height: 0 },
      paragraphJSON(''),
    );
    const fixed = addTextToGraph(graph, 'fixed', { width: 200, height: 50 });
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(rect);

    const measured = new Map<string, { width: number; fullHeight: number }>([
      [both, { width: 129.25, fullHeight: 121.5 }],
      [heightOnly, { width: 150, fullHeight: 40 }],
      [singleLine, { width: 110, fullHeight: 60 }],
      [emptyBoth, { width: 0, fullHeight: 20 }],
      [emptyHeight, { width: 0, fullHeight: 20 }],
    ]);
    const requests: TextLayoutMetricsRequest[] = [];
    install({
      internFont: () => 0,
      measureText(request) {
        const size = measured.get(request.nodeId);
        if (!size)
          throw new Error(`Unexpected measurement of ${request.nodeId}`);
        requests.push(request);
        return {
          revision: request.revision,
          logicalSize: { width: size.width, height: size.fullHeight },
          firstLine: { blockSize: 20, baselineFromTop: 16 },
        };
      },
    });

    const { state, commitEphemeralMock, commitMock } = makeContext(graph);
    const localScene = geometryTestScene(graph);
    const system = new SceneGeometrySystem();
    system.init({ state, localScene } as never);
    try {
      system.update();

      expect(requests.map(({ nodeId }) => nodeId).sort()).toEqual(
        [...measured.keys()].sort(),
      );
      expect(requests.find(({ nodeId }) => nodeId === both)).toMatchObject({
        boxWidth: 137,
        boxHeight: 41,
      });
      expect(
        requests.find(({ nodeId }) => nodeId === emptyBoth)?.document
          .byteLength,
      ).toBeGreaterThan(0);

      const boxes = [
        [both, { width: 130, height: 122 }, { width: 137, height: 41 }],
        [heightOnly, { width: 80, height: 40 }, { width: 80, height: 1 }],
        [singleLine, { width: 110, height: 20 }, { width: 1, height: 1 }],
        [emptyBoth, { width: 0, height: 20 }, { width: 0, height: 0 }],
        [emptyHeight, { width: 100, height: 20 }, { width: 100, height: 0 }],
        [fixed, { width: 200, height: 50 }, { width: 200, height: 50 }],
        [rect.id, { width: 100, height: 100 }, { width: 100, height: 100 }],
      ] as const;
      const expectBoxes = () => {
        for (const [id, effective, authored] of boxes) {
          expect(
            localScene.getEffectiveNode(id)?.components.transform,
            id,
          ).toMatchObject(effective);
          expect(graph.getNode(id)?.components.transform, id).toMatchObject(
            authored,
          );
        }
      };
      expectBoxes();

      system.update();
      // Force another frame through the version gate without changing layout.
      graph.updateComponent(both, 'appearance', { opacity: 0.5 });
      system.update();

      expectBoxes();
      expect(requests).toHaveLength(measured.size);
      expect(commitEphemeralMock).not.toHaveBeenCalled();
      expect(commitMock).not.toHaveBeenCalled();
    } finally {
      system.destroy();
      graph.destroy();
    }
  });

  it('falls back to the full measured height when there is no first line', () => {
    expect(
      textBoxFromMetrics(
        'auto-width',
        {
          revision: 3,
          logicalSize: { width: 40, height: 12 },
          firstLine: null,
        },
        { width: 999, height: 999 },
      ),
    ).toEqual({ width: 40, height: 12 });
  });
});

describe('text intrinsic sizing: convergence', () => {
  it('a second projection over an unchanged node emits no transform patch', () => {
    // Ceiling before storage makes repeated projections converge on the same
    // integer transform.
    const { graph, nodeId } = textGraph('auto-both', {
      width: 300,
      height: 80,
    });
    install(
      constantProvider({
        logicalSize: { width: 129.25, height: 121.5 },
        firstLine: { blockSize: 121.5, baselineFromTop: 97.2 },
      }),
    );

    const projection = new SceneGeometryProjection();

    const first = projection.project(graphGeometryRead(graph));
    expect(first.patches.get(nodeId)?.transform).toMatchObject({
      width: 130,
      height: 122,
    });
    writeGeometryPlan(graph, first.patches);
    expect(
      geometryTestScene(graph).getEffectiveNode(nodeId)!.components.transform,
    ).toMatchObject({
      width: 130,
      height: 122,
    });

    // Nothing about the node changed since the first projection (same
    // document, same mode, same box) so the second run must write nothing.
    const second = projection.project(graphGeometryRead(graph));
    expect(second.patches.has(nodeId)).toBe(false);
  });
});

describe('text intrinsic sizing: the same-frame guarantee', () => {
  it('refuses metrics measured against another revision, writing nothing', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 300, height: 80, rotation: 0 },
    });
    graph.addNode(node);
    graph.updateComponent(node.id, 'text', { autoResize: 'auto-both' });
    writeContent(graph, node.id, paragraphJSON('Hello'));

    const stale: TextLayoutMetricsProvider = {
      internFont: () => 0,
      measureText: (request) => ({
        ...CANONICAL,
        // One behind: this measurement describes a different revision.
        revision: request.revision + 1,
      }),
    };
    install(stale);

    const system = new SceneGeometrySystem();
    system.init({
      state: makeContext(graph).state,
      localScene: geometryTestScene(graph),
    } as never);
    expect(() => system.update()).toThrow(/revision/);

    // Nothing was committed: the box is untouched, not half-sized.
    expect(
      geometryTestScene(graph).getEffectiveNode(node.id)!.components.transform,
    ).toMatchObject({
      width: 300,
      height: 80,
    });
  });

  it('leaves the box alone when the provider could not answer', () => {
    // The one failure the stage absorbs: a transport that reports it could not
    // measure this payload degrades to a stale box, never an invented one.
    const { graph, nodeId } = textGraph('auto-both', {
      width: 300,
      height: 80,
    });
    install({
      internFont: () => 0,
      measureText: () => {
        throw new TextLayoutMetricsError(
          '4097 document bytes exceeds the synchronous 4096-byte limit',
          'measurement-limit-exceeded',
        );
      },
    });

    const { state, commitEphemeralMock } = makeContext(graph);
    const system = new SceneGeometrySystem();
    system.init({ state, localScene: geometryTestScene(graph) } as never);
    expect(() => system.update()).not.toThrow();

    expect(
      geometryTestScene(graph).getEffectiveNode(nodeId)!.components.transform,
    ).toMatchObject({
      width: 300,
      height: 80,
    });
    expect(commitEphemeralMock.mock.calls.length).toBe(0);
  });

  it('rejects a huge document before allocating or calling the measurement transport', () => {
    const { graph, nodeId } = textGraph('auto-both', {
      width: 300,
      height: 80,
    });
    writeContent(graph, nodeId, paragraphJSON('x'.repeat(1_000_000)));
    const provider = constantProvider({
      logicalSize: CANONICAL.logicalSize,
      firstLine: CANONICAL.firstLine,
    });
    install(provider);

    const { state, commitEphemeralMock } = makeContext(graph);
    const system = new SceneGeometrySystem();
    system.init({ state, localScene: geometryTestScene(graph) } as never);
    system.update();

    expect(provider.requests).toHaveLength(0);
    expect(
      geometryTestScene(graph).getEffectiveNode(nodeId)!.components.transform,
    ).toMatchObject({
      width: 300,
      height: 80,
    });
    expect(commitEphemeralMock).not.toHaveBeenCalled();
    expect(system.getDiagnostics()).toEqual([
      expect.objectContaining({
        kind: 'text-measurement-limit',
        // A whole-scene projection has the raised aggregate budget; a single
        // request past the synchronous limit is still never measured.
        maxBytes: MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
        admittedBytes: 0,
        firstRejectedNodeId: nodeId,
      }),
    ]);
  });

  it('bounds incremental text and completes the same authored boxes in cold off-thread and commit passes', () => {
    const graph = createStandaloneSceneGraph();
    const measure = () =>
      constantProvider({
        logicalSize: CANONICAL.logicalSize,
        firstLine: CANONICAL.firstLine,
      });
    const interactive = measure();
    install(interactive);
    const system = new SceneGeometrySystem();
    system.init({
      state: makeContext(graph).state,
      localScene: geometryTestScene(graph),
    } as never);
    system.update();
    const nodeIds: string[] = [];
    for (let index = 0; index < 10; index += 1) {
      const node = createNode('text', {
        transform: {
          x: 0,
          y: index * 100,
          width: 300,
          height: 80,
          rotation: 0,
        },
      });
      graph.addNode(node);
      graph.updateComponent(node.id, 'text', { autoResize: 'auto-both' });
      writeContent(graph, node.id, paragraphJSON('a'.repeat(500)));
      nodeIds.push(node.id);
    }
    // An interactive frame: the texts arrive after the scene was projected.
    const { nodes, nodeTouches } = drainNodeChanges(graph);
    system.update({
      isEmpty: false,
      nodes,
      nodeTouches,
      viewport: false,
      selection: false,
      background: false,
      cursor: false,
      editing: false,
      tokens: false,
      presence: false,
    });

    // Each request is 582 bytes (82 bytes of records + 500 bytes of text), so
    // exactly seven fit (4,074 bytes); the eighth exhausts the 4,096-byte pass
    // and the loop stops before flattening or mutating nodes nine and ten.
    expect(interactive.requests).toHaveLength(7);
    const widths = nodeIds.map(
      (id) =>
        geometryTestScene(graph).getEffectiveNode(id)!.components.transform
          .width,
    );
    expect(widths.filter((width) => width === 130)).toHaveLength(7);
    expect(widths.filter((width) => width === 300)).toHaveLength(3);
    expect(system.getDiagnostics()).toEqual([
      expect.objectContaining({
        kind: 'text-measurement-limit',
        maxBytes: 4096,
        admittedBytes: 4074,
        firstRejectedBytes: 582,
        // The untouched tail is named, so the next frame projects exactly it.
        deferredIds: nodeIds
          .filter(
            (id) =>
              geometryTestScene(graph).getEffectiveNode(id)!.components
                .transform.width === 300,
          )
          .sort(),
      }),
    ]);

    system.destroy();

    // Only the interactive view changed. The other entry points must still
    // see all ten original boxes and measure them with independent cold caches.
    const authoredBoxes = () =>
      nodeIds.map((id) => {
        const { width, height } = graph.getNode(id)!.components.transform;
        return { width, height };
      });
    const startingBoxes = nodeIds.map(() => ({ width: 300, height: 80 }));
    expect(authoredBoxes()).toEqual(startingBoxes);

    const offThread = measure();
    install(offThread);
    // 10 × 582 bytes: over the interactive 4,096-byte ceiling, inside 8 KiB.
    const offThreadResult = new SceneGeometryProjection({
      maxTextMeasurementBytesPerPass: 8 * 1024,
    }).project(graphGeometryRead(graph));
    expect(offThreadResult.diagnostics).toEqual([]);
    expect(offThread.requests).toHaveLength(10);
    expect(
      nodeIds.map((id) => offThreadResult.patches.get(id)?.transform?.width),
    ).toEqual(nodeIds.map(() => 130));
    expect(authoredBoxes()).toEqual(startingBoxes);

    expect(
      () =>
        new SceneGeometryProjection({ maxTextMeasurementBytesPerPass: 1024 }),
    ).toThrow(RangeError);
    expect(
      () =>
        new SceneGeometryProjection({
          maxTextMeasurementBytesPerPass: 64 * 1024 * 1024,
        }),
    ).toThrow(RangeError);

    // A commit cannot leave a tail for a later frame. A token Theme switch
    // across a page failed whole when commit inherited the 4,096-byte limit.
    const commit = measure();
    install(commit);
    const committed = materializeSceneGeometry(graph, nodeIds);
    expect(committed.diagnostics).toEqual([]);
    expect(commit.requests).toHaveLength(10);
    for (const id of nodeIds)
      expect(graph.getNode(id)!.components.transform.width).toBe(130);
  });

  it('still refuses a commit with text no single synchronous request may measure', () => {
    const graph = createStandaloneSceneGraph();
    install(
      constantProvider({
        logicalSize: CANONICAL.logicalSize,
        firstLine: CANONICAL.firstLine,
      }),
    );
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 300, height: 80, rotation: 0 },
    });
    graph.addNode(node);
    graph.updateComponent(node.id, 'text', { autoResize: 'auto-both' });
    writeContent(graph, node.id, paragraphJSON('a'.repeat(5000)));

    expect(() => materializeSceneGeometry(graph, [node.id])).toThrow(
      'Scene geometry projection did not converge',
    );
  });

  it('reuses an intrinsic measurement when the same pass asks for its baseline', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    graph.updateComponent(frame.id, 'children', {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        alignment: { horizontal: 'start', vertical: 'baseline' },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    });
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
    });
    graph.addNode(text, frame.id);
    graph.updateComponent(text.id, 'text', { autoResize: 'auto-width' });
    // 2,180 encoded bytes: one request fits the 4 KiB ledger, two do not.
    writeContent(graph, text.id, paragraphJSON('x'.repeat(2_100)));
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 60, height: 50, rotation: 0 },
    });
    graph.addNode(rect, frame.id);
    const provider = constantProvider({
      logicalSize: { width: 50, height: 30 },
      firstLine: { blockSize: 30, baselineFromTop: 10 },
    });
    install(provider);

    const projected = new SceneGeometryProjection().project(
      graphGeometryRead(graph),
    );

    expect(projected.diagnostics).toEqual([]);
    expect(provider.requests).toHaveLength(1);
    // The rect's synthetic baseline is 40. Canonical text baseline 10 places
    // the text at y=30; the synthetic text fallback would place it at y=16.
    expect(projected.patches.get(text.id)?.transform?.y).toBe(30);
  });

  it('writes no text geometry at all when no provider is installed', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 300, height: 80, rotation: 0 },
    });
    graph.addNode(node);
    graph.updateComponent(node.id, 'text', { autoResize: 'auto-both' });
    writeContent(graph, node.id, paragraphJSON('Hello'));

    setActiveTextLayoutMetricsProvider(null);
    const { state, commitEphemeralMock } = makeContext(graph);
    const system = new SceneGeometrySystem();
    system.init({ state, localScene: geometryTestScene(graph) } as never);
    system.update();

    expect(
      geometryTestScene(graph).getEffectiveNode(node.id)!.components.transform,
    ).toMatchObject({
      width: 300,
      height: 80,
    });
    expect(commitEphemeralMock.mock.calls.length).toBe(0);
  });
});

describe('text intrinsic sizing: when a measurement is taken', () => {
  const text = () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 200, height: 40, rotation: 0 },
    });
    graph.addNode(node);
    graph.updateComponent(node.id, 'text', { autoResize: 'auto-both' });
    writeContent(graph, node.id, paragraphJSON('Hello'));
    return { graph, node };
  };

  it('keeps a page of more than 4096 texts measured', () => {
    const { graph, node } = text();
    const component = graph.getNode(node.id)!.components.text!;
    const ids = Array.from({ length: 4_200 }, (_, i) => `text-${i}`);
    const provider = constantProvider({
      logicalSize: { width: 10, height: 10 },
      firstLine: { blockSize: 10, baselineFromTop: 8 },
    });
    clearTextIntrinsicMetricsCache(provider);
    const box = { width: 200, height: 40 };
    const measureAll = () => {
      for (const id of ids) measureTextIntrinsic(provider, id, component, box);
    };
    measureAll();
    expect(provider.requests.length).toBe(ids.length);
    // A second pass over the same page is answered from memory.
    measureAll();
    expect(provider.requests.length).toBe(ids.length);
  });

  it('reuses unchanged text and invalidates measurement for settings and body edits', () => {
    const { graph, node } = text();
    const provider = constantProvider({
      logicalSize: CANONICAL.logicalSize,
      firstLine: CANONICAL.firstLine,
    });
    clearTextIntrinsicMetricsCache(provider);

    const box = { width: 200, height: 40 };
    const component = () =>
      geometryTestScene(graph).getEffectiveNode(node.id)!.components.text!;
    const size = () =>
      measureTextIntrinsic(provider, node.id, component(), box);
    const first = size();
    expect(size()).toEqual(first);
    expect(
      measureTextIntrinsic(provider, node.id, { ...component() }, box),
    ).toEqual(first);
    expect(provider.requests.map(({ revision }) => revision)).toEqual([0]);

    graph.updateComponent(node.id, 'text', { maxLines: 2 });
    size();
    expect(provider.requests.map(({ revision }) => revision)).toEqual([0, 1]);

    writeContent(graph, node.id, paragraphJSON('Hello!'));
    size();
    expect(provider.requests.map(({ revision }) => revision)).toEqual([
      0, 1, 2,
    ]);
  });

  it('remembers a text in the two boxes it is asked for by turns', () => {
    const { graph, node } = text();
    const provider = constantProvider({
      logicalSize: CANONICAL.logicalSize,
      firstLine: CANONICAL.firstLine,
    });
    graph.updateComponent(node.id, 'text', {
      autoResize: 'auto-height',
      textTruncation: 'ending',
    });
    clearTextIntrinsicMetricsCache(provider);
    const component = geometryTestScene(graph).getEffectiveNode(node.id)!
      .components.text!;
    const askedFor = (...boxes: readonly (readonly [number, number])[]) => {
      provider.requests.length = 0;
      for (const [width, height] of boxes)
        measureTextIntrinsic(provider, node.id, component, { width, height });
      return provider.requests.map(({ boxWidth, boxHeight }) => [
        boxWidth,
        boxHeight,
      ]);
    };
    const stored = [163, 40] as const;
    const fitted = [162.73, 40] as const;
    const taller = [163, 60] as const;
    expect(askedFor(stored, fitted, stored, fitted, stored)).toEqual([
      stored,
      fitted,
    ]);
    // A third box takes the place of the one not asked for since.
    expect(askedFor(taller, stored, taller, stored)).toEqual([taller]);
    expect(askedFor(fitted)).toEqual([fitted]);
    clearTextIntrinsicMetricsCache(provider);
    expect(askedFor(stored)).toEqual([stored]);
  });

  it('re-measures a wrapping mode when the box width moves, and an unwrapped mode never does', () => {
    const { graph, node } = text();
    const provider = constantProvider({
      logicalSize: { width: 129.25, height: 121.5 },
      firstLine: { blockSize: 121.5, baselineFromTop: 97.2 },
    });

    // auto-height WRAPS to the box, so a different width is a different layout.
    graph.updateComponent(node.id, 'text', { autoResize: 'auto-height' });
    clearTextIntrinsicMetricsCache(provider);
    const wrapping = geometryTestScene(graph).getEffectiveNode(node.id)!
      .components.text!;
    measureTextIntrinsic(provider, node.id, wrapping, {
      width: 200,
      height: 40,
    });
    measureTextIntrinsic(provider, node.id, wrapping, {
      width: 120,
      height: 40,
    });
    expect(provider.requests.length).toBe(2);

    // auto-both lays out UNBOUNDED: the width the fixpoint is growing toward
    // cannot change the answer, so it must not force another layout.
    graph.updateComponent(node.id, 'text', { autoResize: 'auto-both' });
    clearTextIntrinsicMetricsCache(provider);
    const requestsBeforeUnbounded = provider.requests.length;
    const unbounded = geometryTestScene(graph).getEffectiveNode(node.id)!
      .components.text!;
    measureTextIntrinsic(provider, node.id, unbounded, {
      width: 200,
      height: 40,
    });
    measureTextIntrinsic(provider, node.id, unbounded, {
      width: 129.25,
      height: 40,
    });
    expect(provider.requests.length).toBe(requestsBeforeUnbounded + 1);
  });

  it('passes the box it was given as the wrap constraint', () => {
    // The stage reads the EFFECTIVE transform (patched, overlaid, or mid
    // ephemeral gesture) so whatever box it sees is the box the measurement
    // wraps to, matching what render-core's `effective_layout_box` gives paint.
    const { graph, node } = text();
    const provider = constantProvider({
      logicalSize: { width: 129.25, height: 121.5 },
      firstLine: { blockSize: 121.5, baselineFromTop: 97.2 },
    });
    clearTextIntrinsicMetricsCache(provider);
    graph.updateComponent(node.id, 'text', { autoResize: 'auto-height' });

    measureTextIntrinsic(
      provider,
      node.id,
      geometryTestScene(graph).getEffectiveNode(node.id)!.components.text!,
      { width: 91.5, height: 33.25 },
    );

    expect(provider.requests[0]).toMatchObject({
      boxWidth: 91.5,
      boxHeight: 33.25,
    });
  });
});

describe('text intrinsic sizing: first-frame lifecycle', () => {
  /** One text node driven through a series of mutations by a real system. */
  function scenario(mode: AutoResize = 'auto-both') {
    const graph = createStandaloneSceneGraph();
    const node = createNode('text', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    });
    graph.addNode(node);
    graph.updateComponent(node.id, 'text', { autoResize: mode });
    return { graph, nodeId: node.id };
  }

  /**
   * A provider that answers from a per-payload table, keyed by the exact bytes
   * it is handed. Every answer echoes the request's revision, so a test can
   * assert the box a node ended up with was measured against the payload that
   * mutation produced, not the previous one.
   */
  function payloadProvider(
    sizeFor: (document: Uint8Array) => { width: number; height: number },
  ) {
    const requests: TextLayoutMetricsRequest[] = [];
    const provider: TextLayoutMetricsProvider = {
      internFont: () => 0,
      measureText: (request) => {
        requests.push(request);
        const size = sizeFor(request.document);
        return {
          revision: request.revision,
          logicalSize: size,
          firstLine: { blockSize: size.height, baselineFromTop: size.height },
        };
      },
    };
    return { provider, requests };
  }

  /** Size grows with the encoded payload's length: a stand-in for "the text changed". */
  const byLength = () =>
    payloadProvider((document) => ({
      width: document.byteLength,
      height: 121.5,
    }));

  it.each([
    ['click-create empty text', () => paragraphJSON('')],
    ['the first typed character', () => paragraphJSON('A')],
    ['a kerning-sensitive edit (AV → To)', () => paragraphJSON('To')],
    ['a longer line', () => paragraphJSON('Hello world')],
    ['a second paragraph', () => multiParagraphJSON(['A', 'B'])],
  ])('sizes from the mutation’s own payload: %s', (_label, build) => {
    const { graph, nodeId } = scenario();
    const { provider, requests } = byLength();
    install(provider);
    const system = new SceneGeometrySystem();
    system.init({
      state: makeContext(graph).state,
      localScene: geometryTestScene(graph),
    } as never);

    writeContent(graph, nodeId, build());
    system.update();

    const answered = requests.at(-1)!;
    expect(
      geometryTestScene(graph).getEffectiveNode(nodeId)!.components.transform
        .width,
    ).toBe(answered.document.byteLength);

    // A second projection over the settled scene changes nothing and takes no
    // new measurement: the payload is the same, so the answer must be too.
    const before = requests.length;
    system.update();
    expect(requests.length).toBe(before);
    expect(
      geometryTestScene(graph).getEffectiveNode(nodeId)!.components.transform
        .width,
    ).toBe(answered.document.byteLength);
  });

  it('re-sizes across an edit, an undo and a redo', () => {
    const { graph, nodeId } = scenario();
    const { provider, requests } = byLength();
    install(provider);
    const system = new SceneGeometrySystem();
    system.init({
      state: makeContext(graph).state,
      localScene: geometryTestScene(graph),
    } as never);

    const widthAfter = (json: object): number => {
      writeContent(graph, nodeId, json);
      system.update();
      return geometryTestScene(graph).getEffectiveNode(nodeId)!.components
        .transform.width;
    };

    const short = widthAfter(paragraphJSON('A'));
    const long = widthAfter(paragraphJSON('A much longer line of text'));
    // Undo and redo reach geometry as ordinary document states; the box has to
    // follow the state, not the direction of travel.
    const undone = widthAfter(paragraphJSON('A'));
    const redone = widthAfter(paragraphJSON('A much longer line of text'));

    expect(long).toBeGreaterThan(short);
    expect(undone).toBe(short);
    expect(redone).toBe(long);
    for (const request of requests) {
      expect(request.revision).toBe(requests.indexOf(request));
    }
  });

  it('sends the caret’s typing style only for the actively edited empty node', () => {
    // The pending style lives in PM storedMarks, so on its first frame the
    // actively edited node must carry it in a synthesized zero-length run.
    const { graph, nodeId } = scenario();
    writeContent(graph, nodeId, paragraphJSON(''));
    const inactiveId = addTextToGraph(
      graph,
      'auto-both',
      { width: 1, height: 1 },
      paragraphJSON(''),
    );

    const provider = new FixtureTextLayoutMetricsProvider();
    provider.register(nodeId, 0, {
      revision: 0,
      logicalSize: { width: 0, height: 24 },
      firstLine: { blockSize: 24, baselineFromTop: 19 },
    });
    provider.register(inactiveId, 0, {
      revision: 0,
      logicalSize: { width: 0, height: 20 },
      firstLine: { blockSize: 20, baselineFromTop: 16 },
    });
    install(provider);

    const defaults: TextCreationProperties = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      fontSize: 30,
      lineHeight: { unit: 'px', value: 24 },
    };
    const { state } = makeContext(graph, { nodeId, defaults });
    const localScene = geometryTestScene(graph);
    const system = new SceneGeometrySystem();
    system.init({ state, localScene } as never);
    try {
      system.update();

      expect(
        localScene.getEffectiveNode(nodeId)?.components.transform,
      ).toMatchObject({
        width: 0,
        height: 24,
      });
      expect(
        localScene.getEffectiveNode(inactiveId)?.components.transform,
      ).toMatchObject({
        width: 0,
        height: 20,
      });
      expect(provider.requests.map((request) => request.nodeId).sort()).toEqual(
        [nodeId, inactiveId].sort(),
      );
      const actual = provider.requests.find(
        (request) => request.nodeId === nodeId,
      )!;
      const inactive = provider.requests.find(
        (request) => request.nodeId === inactiveId,
      )!;
      expect(actual).not.toHaveProperty('emptyDocumentStyle');

      // Inspect requests actually made by the system. The explicit encodings
      // distinguish a missing caret style from a style that leaked to its neighbour.
      const canonical = (id: string) => ({
        nodeId: id,
        revision: 0,
        text: graph.getNode(id)!.components.text!,
        boxWidth: 1,
        boxHeight: 1,
        internFont: provider.internFont,
      });
      const plain = createTextLayoutMetricsRequest(canonical(inactiveId));
      const styled = createTextLayoutMetricsRequest({
        ...canonical(nodeId),
        emptyParagraphStyle: { ...defaults, italic: false },
      });
      expect(inactive.document).toEqual(plain.document);
      expect(actual.document).toEqual(styled.document);
      expect(actual.document).not.toEqual(inactive.document);
    } finally {
      system.destroy();
      graph.destroy();
    }
  });
});

describe('text intrinsic sizing: a large remote update settles across frames', () => {
  /**
   * The engine's frame loop, reduced to what Scene Geometry sees: each frame
   * drains the graph's coherent change journal, unions whatever a system
   * `markNode`-ed during the previous frame, and runs `update` only when that
   * set is non-empty; an empty dirty set is a frame the engine sleeps through.
   */
  function frameLoop(graph: ReturnType<typeof createStandaloneSceneGraph>) {
    const marked = new Set<string>();
    const { state } = makeContext(graph);
    const system = new SceneGeometrySystem();
    system.init({
      localScene: geometryTestScene(graph),
      state,
      dirtyTracker: {
        flush: () => {
          throw new Error('not used');
        },
        markAll: () => {
          throw new Error('not used');
        },
        markNode: (id: string) => marked.add(id),
      },
    } as never);
    graph.getRecentNodeChanges();
    system.update();
    marked.clear();
    /** Run one frame; `false` when the loop would have slept instead. */
    const frame = (): boolean => {
      const { nodes: changed, nodeTouches } = drainNodeChanges(graph);
      const nodes = new Set([...changed, ...marked]);
      marked.clear();
      if (nodes.size === 0) return false;
      system.update({
        isEmpty: false,
        nodes,
        nodeTouches,
        viewport: false,
        selection: false,
        background: false,
        cursor: false,
        editing: false,
        tokens: false,
        presence: false,
      });
      return true;
    };
    return { system, frame, state };
  }

  function addTextNodes(
    graph: ReturnType<typeof createStandaloneSceneGraph>,
    count: number,
    parentId?: string,
  ): string[] {
    const ids: string[] = [];
    graph.batchUpdate(() => {
      for (let index = 0; index < count; index += 1) {
        const node = createNode('text', {
          transform: { x: 0, y: index * 40, width: 7, height: 7, rotation: 0 },
        });
        graph.addNode(node, parentId);
        graph.updateComponent(node.id, 'text', { autoResize: 'auto-both' });
        writeContent(graph, node.id, paragraphJSON(`Line ${index} `.repeat(6)));
        ids.push(node.id);
      }
    });
    return ids;
  }

  it('sizes every text node of a one-update 200-node design, not just the first 4 KiB', () => {
    const graph = createStandaloneSceneGraph();
    const provider = constantProvider({
      logicalSize: CANONICAL.logicalSize,
      firstLine: CANONICAL.firstLine,
    });
    install(provider);
    const { frame, system } = frameLoop(graph);

    const ids = addTextNodes(graph, 200);
    let frames = 0;
    let largestFrame = 0;
    for (let before = 0; frame(); before = provider.requests.length) {
      largestFrame = Math.max(largestFrame, provider.requests.length - before);
      frames += 1;
      if (frames === 1) {
        expect(system.hasDeferredWork()).toBe(true);
        expect(system.hasDeferredWorkFor(new Set(['unrelated']))).toBe(false);
        expect(system.hasDeferredWorkFor(new Set(ids))).toBe(true);
      }
      if (frames > 200) throw new Error('never went back to sleep');
    }

    // Each node is laid out exactly once, and no frame lays out more than one
    // 4 KiB budget of it (every request here is 128–134 bytes).
    expect(provider.requests).toHaveLength(200);
    expect(largestFrame).toBeLessThanOrEqual(Math.floor(4096 / 128));
    // Progress every frame: ~27 KiB settles in seven budgets plus the frame
    // that confirms the last writes, not in one frame per node.
    expect(frames).toBeLessThanOrEqual(9);
    const unsized = ids.filter((id) => {
      const { width, height } =
        geometryTestScene(graph).getEffectiveNode(id)!.components.transform;
      return width !== 130 || height !== 122;
    });
    expect(unsized).toEqual([]);
    expect(system.getDiagnostics()).toEqual([]);
  });

  /** A vertical hugging stack with no padding or gap, so its box is exactly its children. */
  function addHuggingStack(
    graph: ReturnType<typeof createStandaloneSceneGraph>,
  ): string {
    const stack = createNode('frame', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.batchUpdate(() => {
      graph.addNode(stack);
      graph.updateComponent(stack.id, 'children', {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          distribution: { mode: 'packed', gap: 0 },
        },
      });
    });
    return stack.id;
  }

  function settle(frame: () => boolean): number {
    let frames = 0;
    while (frame()) {
      frames += 1;
      if (frames > 200) throw new Error('never went back to sleep');
    }
    return frames;
  }

  it('keeps the loop awake when the admitted prefix changes no box', () => {
    const graph = createStandaloneSceneGraph();
    const provider = constantProvider({
      logicalSize: CANONICAL.logicalSize,
      firstLine: CANONICAL.firstLine,
    });
    install(provider);
    const { frame } = frameLoop(graph);

    const ids = addTextNodes(graph, 200);
    // Every node but the last ten (in the order the stage visits them) is
    // already at its measured box, so the first frames admit text whose
    // measurement writes nothing. Nothing the graph echoes back as dirty.
    const owed = [...ids]
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      .slice(-10);
    graph.batchUpdate(() => {
      for (const id of ids) {
        if (owed.includes(id)) continue;
        graph.updateComponent(id, 'transform', { width: 130, height: 122 });
      }
    });
    settle(frame);

    expect(
      owed.filter(
        (id) =>
          geometryTestScene(graph).getEffectiveNode(id)!.components.transform
            .width !== 130,
      ),
    ).toEqual([]);
  });

  it('is not held back by a sibling too large for any single measurement', () => {
    const graph = createStandaloneSceneGraph();
    const provider = constantProvider({
      logicalSize: CANONICAL.logicalSize,
      firstLine: CANONICAL.firstLine,
    });
    install(provider);
    const { frame, system } = frameLoop(graph);

    const stackId = addHuggingStack(graph);
    // Created first, so it is the first child every layout pass reads.
    const [huge] = addTextNodes(graph, 1, stackId);
    writeContent(graph, huge!, paragraphJSON('x'.repeat(10_000)));
    const ids = addTextNodes(graph, 200, stackId);
    settle(frame);

    expect(
      ids.filter(
        (id) =>
          geometryTestScene(graph).getEffectiveNode(id)!.components.transform
            .width !== CANONICAL.logicalSize.width,
      ),
    ).toEqual([]);
    // The oversized node keeps its box and stays reported, not owed.
    expect(
      geometryTestScene(graph).getEffectiveNode(huge!)!.components.transform
        .width,
    ).toBe(7);
    expect(system.getDiagnostics()).toEqual([
      expect.objectContaining({
        kind: 'text-measurement-limit',
        firstRejectedNodeId: huge,
      }),
    ]);
    expect(system.getDiagnostics()[0]!.deferredIds).toBeUndefined();
  });

  it('settles a hugging auto-layout frame whose 200 text children exceed one pass', () => {
    const graph = createStandaloneSceneGraph();
    const provider = constantProvider({
      logicalSize: CANONICAL.logicalSize,
      firstLine: CANONICAL.firstLine,
    });
    install(provider);
    const { frame } = frameLoop(graph);

    const stack = createNode('frame', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.batchUpdate(() => {
      graph.addNode(stack);
      graph.updateComponent(stack.id, 'children', {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          distribution: { mode: 'packed', gap: 0 },
        },
      });
    });
    const ids = addTextNodes(graph, 200, stack.id);
    let frames = 0;
    while (frame()) {
      frames += 1;
      if (frames > 200) throw new Error('never went back to sleep');
    }

    expect(
      ids.filter(
        (id) =>
          geometryTestScene(graph).getEffectiveNode(id)!.components.transform
            .width !== CANONICAL.logicalSize.width,
      ),
    ).toEqual([]);
    const box = geometryTestScene(graph).getEffectiveNode(stack.id)!.components
      .transform;
    expect({ width: box.width, height: box.height }).toEqual({
      width: CANONICAL.logicalSize.width,
      height: 200 * CANONICAL.logicalSize.height,
    });
  });

  it('measures an opened document ahead, one budget a frame, and sizes it in one whole-scene projection', () => {
    const graph = createStandaloneSceneGraph();
    const provider = constantProvider({
      logicalSize: CANONICAL.logicalSize,
      firstLine: CANONICAL.firstLine,
    });
    install(provider);
    // Opening a document: its texts exist before the first projection, which
    // projects the whole scene. Measured inside it, the whole page's text took
    // one frame; deferred as a tail, each slice re-projected the whole scene
    // (a large import: ~25 frames of ~1.4 s). Measured ahead, the projection runs once.
    const ids = addTextNodes(graph, 1200);
    const { frame, system, state } = frameLoop(graph);
    const unsized = () =>
      ids.filter((id) => {
        const { width, height } =
          geometryTestScene(graph).getEffectiveNode(id)!.components.transform;
        return width !== 130 || height !== 122;
      });

    expect(provider.requests.length).toBeLessThan(1200);
    expect(system.hasDeferredWork()).toBe(true);
    const owed = new Set(ids);
    expect(system.hasDeferredWorkFor(new Set(['unrelated']))).toBe(false);
    expect(system.hasDeferredWorkFor(owed)).toBe(true);
    Object.assign(state, { canProjectDerivedGeometry: () => false });
    expect(system.hasDeferredWorkFor(owed)).toBe(false);
    Reflect.deleteProperty(state, 'canProjectDerivedGeometry');
    expect(system.hasDeferredWorkFor(owed)).toBe(true);
    expect(unsized()).toHaveLength(1200);
    system.takeFrameStats();
    let projections = 0;
    let frames = 0;
    // Each frame is still the whole-scene projection the page asked for.
    while (system.hasDeferredWork() && frames++ < 200) {
      const before = provider.requests.length;
      system.update();
      const measured = provider.requests
        .slice(before)
        .reduce((sum, request) => sum + request.document.byteLength, 0);
      expect(measured).toBeLessThanOrEqual(4096);
      if (system.takeFrameStats().passes > 0) projections += 1;
    }
    expect(settle(frame)).toBeLessThanOrEqual(1);

    expect(projections).toBe(1);
    expect(provider.requests).toHaveLength(1200);
    expect(system.getDiagnostics()).toEqual([]);
    expect(unsized()).toEqual([]);
    expect(system.hasDeferredWork()).toBe(false);
  });

  it('projects an opened document while one of its texts keeps changing', () => {
    const graph = createStandaloneSceneGraph();
    install(
      constantProvider({
        logicalSize: CANONICAL.logicalSize,
        firstLine: CANONICAL.firstLine,
      }),
    );
    const ids = addTextNodes(graph, 1200);
    const { frame, system } = frameLoop(graph);
    system.takeFrameStats();
    let projections = 0;
    // A peer types into one text on every frame while the page measures ahead.
    for (let index = 0; index < 120 && projections === 0; index += 1) {
      writeContent(graph, ids[0]!, paragraphJSON(`Typed ${index}`));
      frame();
      if (system.takeFrameStats().passes > 0) projections += 1;
    }
    expect(projections).toBe(1);
  });

  it('keeps settling a long tail whose budget goes to owed siblings outside the slice', () => {
    const graph = createStandaloneSceneGraph();
    const provider = constantProvider({
      logicalSize: CANONICAL.logicalSize,
      firstLine: CANONICAL.firstLine,
    });
    install(provider);
    const { frame } = frameLoop(graph);
    // One hugging stack: laying out a reopened text re-reads every sibling,
    // so owed siblings in stage order can take the budget ahead of the slice.
    const stackId = addHuggingStack(graph);
    const shallow = addTextNodes(graph, 300, stackId);
    const nestedId = addHuggingStack(graph);
    graph.moveNode(nestedId, stackId);
    // Deeper, so a bottom-up layout reads them before the shallow slice.
    const ids = [...shallow, ...addTextNodes(graph, 300, nestedId)];
    settle(frame);

    expect(
      ids.filter(
        (id) =>
          geometryTestScene(graph).getEffectiveNode(id)!.components.transform
            .width !== CANONICAL.logicalSize.width,
      ),
    ).toEqual([]);
  }, 20_000);

  it('keeps the dependency graph across edits that change no dependency edge', () => {
    const graph = createStandaloneSceneGraph();
    const provider = constantProvider({
      logicalSize: CANONICAL.logicalSize,
      firstLine: CANONICAL.firstLine,
    });
    install(provider);
    const { frame } = frameLoop(graph);
    const stackId = addHuggingStack(graph);
    const ids = addTextNodes(graph, 20, stackId);
    settle(frame);
    const trace = installDevTrace();
    try {
      const rebuilt = () =>
        trace.entries
          .filter((entry) => entry.event === 'scene-geometry.projected')
          .map(
            (entry) =>
              (entry.details as { rebuiltDependencies: boolean })
                .rebuiltDependencies,
          );

      // Typing in a text on a large page used to rebuild every edge of it.
      writeContent(graph, ids[3]!, paragraphJSON('Edited text'));
      graph.updateComponent(ids[4]!, 'appearance', { opacity: 0.5 });
      settle(frame);
      expect(rebuilt()).not.toHaveLength(0);
      expect(rebuilt()).not.toContain(true);

      // Participation is an edge: leaving the flow must rebuild.
      trace.clear();
      graph.updateComponent(ids[5]!, 'layoutChild', {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        participation: 'absolute',
      });
      settle(frame);
      expect(rebuilt()[0]).toBe(true);
    } finally {
      trace.dispose();
    }
  });

  it('reopens a bounded slice of a large owed tail per frame, not the whole tail', () => {
    const graph = createStandaloneSceneGraph();
    const provider = constantProvider({
      logicalSize: CANONICAL.logicalSize,
      firstLine: CANONICAL.firstLine,
    });
    install(provider);
    const trace = installDevTrace();
    try {
      const { frame, system } = frameLoop(graph);
      // A large import leaves ~1.2k texts owed after the first budget.
      const ids = addTextNodes(graph, 1200);
      trace.clear();
      settle(frame);

      const tailFrames = trace.entries
        .filter((entry) => entry.event === 'scene-geometry.projected')
        .map(
          (entry) =>
            entry.details as { owedText: number; invalidations: number | null },
        )
        .filter((details) => details.owedText > 0);
      expect(tailFrames.length).toBeGreaterThan(1);
      // Each tail frame reopens at most one slice of owed text (three text
      // quantities per node) plus the boxes the previous frame wrote: a
      // bound independent of how long the remaining tail is (~3.6k before).
      for (const details of tailFrames)
        expect(details.invalidations).toBeLessThanOrEqual(3 * 128 + 64);
      const unsized = ids.filter((id) => {
        const { width, height } =
          geometryTestScene(graph).getEffectiveNode(id)!.components.transform;
        return width !== 130 || height !== 122;
      });
      expect(unsized).toEqual([]);
      expect(system.getDiagnostics()).toEqual([]);
    } finally {
      trace.dispose();
    }
  }, 20_000);
});
