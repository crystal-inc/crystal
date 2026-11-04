import { fitSceneSelection } from '../../src/render-core/fitSceneSelection';
import { LocalScene } from '@repo/engine/scene';
import { createNativeSceneComponentContext } from '@repo/engine/serialization';
import { cardDesign, BoxMirror } from './delta/_instanceTextDesign';
import { DeltaSerializerV2 } from '../../src/render-core/delta/DeltaSerializerV2';
import { createTestNode as createNode } from '@repo/engine/testing';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { setPlainTextOnYFragment } from '@repo/engine/nodes';
import {
  SceneGeometryProjection,
  MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  type GeometryStage,
} from '../../src/systems/SceneGeometryProjection';
import {
  prepareCandidateRenderGeometry,
  prepareCandidateRenderGeometryWithMetrics,
  prepareCandidateRenderGeometryReadWithMetrics,
} from '../../src/render-core/candidateRenderGeometry';
import { createSceneRasterizerForTesting } from '../../src/render-core/createSceneRasterizer';
import type { SceneRasterizerHostFactoryV1 } from '../../src/render-core/candidateRenderHost';
import { setActiveTextLayoutMetricsProvider } from '../../src/text-metrics/activeTextLayoutMetricsProvider';
import {
  TextLayoutMetricsError,
  type TextLayoutMetricsProvider,
  type TextLayoutMetricsRequest,
} from '../../src/text-metrics';

afterEach(() => setActiveTextLayoutMetricsProvider(null));

function autoTextGraph() {
  const graph = createStandaloneSceneGraph();
  const node = createNode('text', {
    transform: { x: 0, y: 0, width: 3, height: 4, rotation: 0 },
  });
  node.id = 'candidate-text';
  graph.addNode(node);
  graph.updateComponent(node.id, 'text', { autoResize: 'auto-both' });
  return { graph, node };
}

function constantMetrics(
  width: number,
  height: number,
): TextLayoutMetricsProvider & { readonly calls: ReturnType<typeof vi.fn> } {
  const calls = vi.fn();
  return {
    calls,
    internFont: () => 17,
    measureText: (request) => {
      calls(request);
      return {
        revision: request.revision,
        logicalSize: { width, height },
        firstLine: { blockSize: height, baselineFromTop: height * 0.8 },
      };
    },
  };
}

it('uses only the candidate provider even when the ambient canvas disagrees', () => {
  const { graph, node } = autoTextGraph();
  const ambient = constantMetrics(900, 800);
  const candidate = constantMetrics(41.25, 17.5);
  setActiveTextLayoutMetricsProvider(ambient);

  const result = prepareCandidateRenderGeometryWithMetrics(graph, candidate);

  expect(result).toEqual({ ok: true });
  expect(candidate.calls).toHaveBeenCalled();
  expect(ambient.calls).not.toHaveBeenCalled();
  expect(graph.getNode(node.id)!.components.transform).toMatchObject({
    width: 42,
    height: 18,
  });
});

it('returns typed readiness failure instead of retaining authored Auto geometry', () => {
  const { graph, node } = autoTextGraph();
  const provider: TextLayoutMetricsProvider = {
    internFont: () => 17,
    measureText: () => {
      throw new TextLayoutMetricsError(
        'candidate resource is not ready',
        'measurement-unavailable',
      );
    },
  };

  const result = prepareCandidateRenderGeometryWithMetrics(graph, provider);

  expect(result).toEqual({
    ok: false,
    failure: {
      kind: 'text-measurement-unavailable',
      reason: 'measurement-unavailable',
      message: 'text layout metrics: candidate resource is not ready',
    },
  });
  expect(graph.getNode(node.id)!.components.transform).toMatchObject({
    width: 3,
    height: 4,
  });
});

it('classifies intrinsic admission rejection as unavailable text measurement', () => {
  const { graph, node } = autoTextGraph();
  setPlainTextOnYFragment(
    graph.getNode(node.id)!.components.text!.doc,
    'x'.repeat(4_097),
  );
  const provider = constantMetrics(50, 30);

  const result = prepareCandidateRenderGeometryWithMetrics(graph, provider);

  expect(provider.calls).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    ok: false,
    failure: {
      kind: 'text-measurement-unavailable',
      reason: 'measurement-limit-exceeded',
    },
  });
});

it('settles baseline text as a whole candidate rather than an interactive frame slice', () => {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 4_000, height: 100, rotation: 0 },
  });
  frame.id = 'baseline-frame';
  graph.addNode(frame);
  graph.updateComponent(frame.id, 'children', {
    flexLayout: {
      ...DEFAULT_FLEX_LAYOUT,
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      alignment: { horizontal: 'start', vertical: 'baseline' },
    },
  });
  for (let index = 0; index < 52; index += 1) {
    const text = createNode('text', {
      transform: { x: index * 50, y: 0, width: 50, height: 30, rotation: 0 },
    });
    text.id = `baseline-text-${String(index).padStart(2, '0')}`;
    graph.addNode(text, frame.id);
    graph.updateComponent(text.id, 'text', { autoResize: 'fixed' });
  }
  const provider = constantMetrics(50, 30);

  const result = prepareCandidateRenderGeometryWithMetrics(graph, provider);

  // These 52 small paragraphs together exceed an interactive 4KiB slice.
  // The candidate has the same bounded whole-scene policy as a cold canvas.
  expect(provider.calls).toHaveBeenCalledTimes(52);
  expect(result).toEqual({ ok: true });
});

function oscillatingRequest() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
  });
  root.id = 'root';
  graph.addNode(root);
  const snapshot = encodeNativeSceneSnapshot(graph, [root.id]);
  return {
    materialization: {
      snapshot,
      resources: createNativeSceneResourceBundle({
        schemaVersion: 2,
        fonts: [],
        images: [],
        tokenSets: [],
        themes: [],
        themeGroups: [],
        activeThemes: [],
      }),
      snapshotHash: hashNativeSceneSnapshot(snapshot),
    },
    viewport: {
      scale: 1,
      width: 100,
      height: 100,
      contentsOnly: true,
      background: { kind: 'transparent' as const },
      maxOutputBytes: 1_024,
    },
  };
}

it('converges geometry before host creation and refuses a detected periodic patch', async () => {
  const oscillating: GeometryStage = {
    name: 'oscillating-stage',
    project({ read }) {
      const transform = read.getNode('root')!.components.transform;
      return new Map([
        [
          'root',
          {
            transform: {
              ...transform,
              width:
                transform.width === 10 ? 20 : transform.width === 20 ? 30 : 10,
            },
          },
        ],
      ]);
    },
  };
  const observedBaseWidths: number[] = [];
  const observingOscillation = new SceneGeometryProjection({
    stages: [
      {
        ...oscillating,
        project(context) {
          observedBaseWidths.push(
            context.baseRead.getNode('root')!.components.transform.width,
          );
          return oscillating.project(context);
        },
      },
    ],
    maxPasses: 8,
  });
  const createSession = vi.fn<SceneRasterizerHostFactoryV1['createSession']>();
  const rasterizer = createSceneRasterizerForTesting(
    {
      createSession,
    },
    { projection: observingOscillation },
  );

  const result = await rasterizer.rasterize(oscillatingRequest());

  expect(result).toEqual({
    ok: false,
    failures: [
      {
        kind: 'layout-unsettled',
        passes: 3,
        stages: ['oscillating-stage'],
      },
    ],
  });
  expect(createSession).not.toHaveBeenCalled();
  expect(observedBaseWidths).toEqual(new Array(3).fill(10));
});

it('gives the global deadline precedence over non-convergence reported during projection', async () => {
  let clock = 0;
  const oscillating: GeometryStage = {
    name: 'deadline-oscillation',
    project({ read }) {
      clock = 6;
      const transform = read.getNode('root')!.components.transform;
      return new Map([
        [
          'root',
          {
            transform: {
              ...transform,
              width: transform.width === 10 ? 20 : 10,
            },
          },
        ],
      ]);
    },
  };
  const createSession = vi.fn<SceneRasterizerHostFactoryV1['createSession']>();
  const result = await createSceneRasterizerForTesting(
    { createSession },
    {
      now: () => clock,
      projection: new SceneGeometryProjection({
        stages: [oscillating],
        maxPasses: 8,
      }),
    },
  ).rasterize({ ...oscillatingRequest(), timeoutMs: 5 });

  expect(result).toMatchObject({
    ok: false,
    failures: [
      {
        kind: 'operation-failed',
        operation: 'create-session',
        code: 'deadline-exceeded',
      },
    ],
  });
  expect(createSession).not.toHaveBeenCalled();
});

it('projects a real auto-layout graph, commits the converged plan once, and leaves source DTOs unchanged', () => {
  const source = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 40 },
    children: {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal',
        distribution: { mode: 'packed', gap: 20 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    },
  });
  frame.id = 'frame';
  const first = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
  });
  first.id = 'first';
  const second = createNode('rect', {
    transform: { x: 18, y: 0, width: 10, height: 10 },
  });
  second.id = 'second';
  source.addNode(frame);
  source.addNode(first, frame.id);
  source.addNode(second, frame.id);
  const snapshot = encodeNativeSceneSnapshot(source, [frame.id]);
  const resources = createNativeSceneResourceBundle({
    schemaVersion: 2,
    fonts: [],
    images: [],
    tokenSets: [],
    themes: [],
    themeGroups: [],
    activeThemes: [],
  });
  const beforeSnapshot = JSON.stringify(snapshot);
  const beforeResources = JSON.stringify(resources);
  const isolated = createStandaloneSceneGraph();
  const decodedFrame = createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 40 },
    children: {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'horizontal',
        distribution: { mode: 'packed', gap: 20 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
      },
    },
  });
  decodedFrame.id = 'frame';
  const decodedFirst = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
  });
  decodedFirst.id = 'first';
  const decodedSecond = createNode('rect', {
    transform: { x: 18, y: 0, width: 10, height: 10 },
  });
  decodedSecond.id = 'second';
  isolated.addNode(decodedFrame);
  isolated.addNode(decodedFirst, decodedFrame.id);
  isolated.addNode(decodedSecond, decodedFrame.id);
  const updateComponent = vi.spyOn(isolated, 'updateComponent');

  const result = prepareCandidateRenderGeometry(isolated);

  expect(result).toEqual({ ok: true });
  expect(isolated.getNode('second')?.components.transform.x).toBe(30);
  expect(updateComponent).toHaveBeenCalled();
  expect(JSON.stringify(snapshot)).toBe(beforeSnapshot);
  expect(JSON.stringify(resources)).toBe(beforeResources);
});

it('writes one converged returned plan and treats an empty plan as a safe success', () => {
  const graph = createStandaloneSceneGraph();
  const root = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
  });
  root.id = 'root';
  graph.addNode(root);
  const convergent: GeometryStage = {
    name: 'convergent-stage',
    project({ read }) {
      const transform = read.getNode(root.id)!.components.transform;
      return new Map([[root.id, { transform: { ...transform, width: 20 } }]]);
    },
  };
  const updateComponent = vi.spyOn(graph, 'updateComponent');

  const changed = prepareCandidateRenderGeometry(
    graph,
    new SceneGeometryProjection({ stages: [convergent], maxPasses: 8 }),
  );

  expect(changed).toEqual({ ok: true });
  expect(updateComponent).toHaveBeenCalledTimes(1);
  expect(graph.getNode(root.id)?.components.transform.width).toBe(20);

  updateComponent.mockClear();
  const empty = prepareCandidateRenderGeometry(
    graph,
    new SceneGeometryProjection({ stages: [], maxPasses: 8 }),
  );
  expect(empty).toEqual({ ok: true });
  expect(updateComponent).not.toHaveBeenCalled();
});

it('owns a frozen code-unit-sorted unique stage list and performs no non-convergent write', () => {
  const graph = createStandaloneSceneGraph();
  const root = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
  });
  root.id = 'root';
  graph.addNode(root);
  const togglingStage = (
    name: string,
    key: 'width' | 'height' | 'x',
  ): GeometryStage => ({
    name,
    project({ read }) {
      const transform = read.getNode(root.id)!.components.transform;
      const initial = key === 'x' ? 0 : 10;
      const second = key === 'x' ? 1 : 20;
      const third = key === 'x' ? 2 : 30;
      return new Map([
        [
          root.id,
          {
            transform: {
              ...transform,
              [key]:
                transform[key] === initial
                  ? second
                  : transform[key] === second
                    ? third
                    : initial,
            },
          },
        ],
      ]);
    },
  });
  const updateComponent = vi.spyOn(graph, 'updateComponent');

  const result = prepareCandidateRenderGeometry(
    graph,
    new SceneGeometryProjection({
      stages: [
        togglingStage('z-stage', 'width'),
        togglingStage('a-stage', 'height'),
        togglingStage('z-stage', 'x'),
      ],
      maxPasses: 8,
    }),
  );

  expect(result).toEqual({
    ok: false,
    failure: {
      kind: 'layout-unsettled',
      passes: 3,
      stages: ['a-stage', 'z-stage'],
    },
  });
  expect(Object.isFrozen(result)).toBe(true);
  if (!result.ok) {
    expect(Object.isFrozen(result.failure)).toBe(true);
    if (result.failure.kind === 'layout-unsettled') {
      expect(Object.isFrozen(result.failure.stages)).toBe(true);
    }
  }
  expect(updateComponent).not.toHaveBeenCalled();
  expect(graph.getNode(root.id)?.components.transform).toMatchObject({
    x: 0,
    width: 10,
    height: 10,
  });
});

it('maps projection and geometry-write exceptions to create-session/internal-error before host allocation', async () => {
  const throwingProjection = new SceneGeometryProjection({
    stages: [
      {
        name: 'throwing-stage',
        project() {
          throw new Error('projection exploded');
        },
      },
    ],
    maxPasses: 8,
  });
  const createSession = vi.fn();
  const projectionResult = await createSceneRasterizerForTesting(
    {
      createSession,
    },
    { projection: throwingProjection },
  ).rasterize(oscillatingRequest());

  expect(projectionResult).toMatchObject({
    ok: false,
    failures: [
      {
        kind: 'operation-failed',
        operation: 'create-session',
        code: 'internal-error',
        message: 'projection exploded',
      },
    ],
  });
  expect(createSession).not.toHaveBeenCalled();

  const request = oscillatingRequest();
  const graphPrototype = Object.getPrototypeOf(
    createStandaloneSceneGraph(),
  ) as {
    updateComponent: (...args: unknown[]) => unknown;
  };
  const updateComponent = vi
    .spyOn(graphPrototype, 'updateComponent')
    .mockImplementation(() => {
      throw new Error('write exploded');
    });
  try {
    const writeResult = await createSceneRasterizerForTesting(
      {
        createSession,
      },
      {
        projection: new SceneGeometryProjection({
          stages: [
            {
              name: 'one-write-stage',
              project({ read }) {
                const transform = read.getNode('root')!.components.transform;
                return new Map([
                  ['root', { transform: { ...transform, width: 20 } }],
                ]);
              },
            },
          ],
          maxPasses: 8,
        }),
      },
    ).rasterize(request);
    expect(writeResult).toMatchObject({
      ok: false,
      failures: [
        {
          kind: 'operation-failed',
          operation: 'create-session',
          code: 'internal-error',
          message: 'write exploded',
        },
      ],
    });
    expect(createSession).not.toHaveBeenCalled();
  } finally {
    updateComponent.mockRestore();
  }
});

it('keeps the existing 4MiB whole-scene ceiling for isolated candidate text', () => {
  const graph = createStandaloneSceneGraph();
  graph.batchUpdate(() => {
    for (let index = 0; index < 1200; index += 1) {
      const text = createNode('text', {
        transform: { x: 0, y: index * 30, width: 300, height: 20 },
      });
      text.id = `many-${index}`;
      graph.addNode(text);
      graph.updateComponent(text.id, 'text', { autoResize: 'auto-both' });
      setPlainTextOnYFragment(
        graph.getNode(text.id)!.components.text!.doc,
        'x'.repeat(3500),
      );
    }
  });
  const result = prepareCandidateRenderGeometryWithMetrics(
    graph,
    constantMetrics(300, 24),
  );
  expect(result).toMatchObject({
    ok: false,
    failure: {
      kind: 'text-measurement-unavailable',
      reason: 'measurement-limit-exceeded',
      message: expect.stringContaining('4194304'),
    },
  });
});

it('prepares the same enclosing Hug layout that the instance wire actually paints', () => {
  const { graph, columnId } = cardDesign(2, { inColumn: true });
  const provider = {
    internFont: () => 17,
    measureText: (request: TextLayoutMetricsRequest) => {
      const override = new TextDecoder()
        .decode(request.document)
        .includes('override');
      return {
        revision: request.revision,
        logicalSize: override
          ? { width: 120, height: 20 }
          : { width: 20, height: 10 },
        firstLine: { blockSize: 20, baselineFromTop: 15 },
      };
    },
  };
  const local = new LocalScene(graph);
  const serializer = new DeltaSerializerV2(
    graph,
    local,
    createNativeSceneComponentContext(graph),
    undefined,
    undefined,
    () => provider,
  );
  try {
    expect(prepareCandidateRenderGeometryWithMetrics(graph, provider)).toEqual({
      ok: true,
    });
    graph.updateComponent(columnId!, 'transform', { x: -120, y: -40 });
    const fit = fitSceneSelection(
      graph,
      [columnId!],
      [...graph.getAllNodes().keys()],
      {
        width: 1,
        height: 1,
        scale: 1,
        contentsOnly: false,
        background: { kind: 'transparent' },
        maxOutputBytes: 1024,
      },
      { kind: 'fit-selection', maxEdgePx: 100, maxScale: 2 },
    );
    expect(fit.ok).toBe(true);
    const mirror = new BoxMirror();
    mirror.apply(serializer.serializeBulk());
    expect(graph.getNode(columnId!)!.components.transform).toMatchObject({
      width: 130,
      height: 60,
    });
    expect(mirror.get(serializer.internedId(columnId!))).toEqual({
      w: 130,
      h: 60,
    });
  } finally {
    serializer.dispose();
    graph.destroy();
  }
});

it('uses the cold whole-scene occurrence budget without changing the interactive 4KiB batches', () => {
  const { graph, instanceIds, columnId } = cardDesign(60, { inColumn: true });
  const provider = {
    internFont: () => 17,
    measureText: (request: TextLayoutMetricsRequest) => ({
      revision: request.revision,
      logicalSize: new TextDecoder()
        .decode(request.document)
        .includes('override')
        ? { width: 120, height: 20 }
        : { width: 20, height: 10 },
      firstLine: { blockSize: 20, baselineFromTop: 15 },
    }),
  };
  const serializer = new DeltaSerializerV2(
    graph,
    new LocalScene(graph),
    createNativeSceneComponentContext(graph),
    undefined,
    undefined,
    () => provider,
    MAX_TEXT_MEASUREMENT_BYTES_PER_PASS,
  );
  try {
    expect(prepareCandidateRenderGeometryWithMetrics(graph, provider)).toEqual({
      ok: true,
    });
    const mirror = new BoxMirror();
    mirror.apply(serializer.serializeBulk());
    expect(graph.getNode(columnId!)!.components.transform.height).toBe(1800);
    expect(
      instanceIds.every(
        (id) => mirror.get(serializer.internedId(id))?.h === 30,
      ),
    ).toBe(true);
    expect(serializer.pendingInstanceTextIds()).toEqual([]);
  } finally {
    serializer.dispose();
    graph.destroy();
  }
});

it('refuses an oversized occurrence instead of fitting a stale source box', () => {
  const { graph } = cardDesign(1, {
    inColumn: true,
    overrideFor: () => `override ${'x'.repeat(5000)}`,
  });
  try {
    expect(
      prepareCandidateRenderGeometryWithMetrics(graph, constantMetrics(20, 10)),
    ).toMatchObject({
      ok: false,
      failure: {
        kind: 'text-measurement-unavailable',
        reason: 'measurement-limit-exceeded',
      },
    });
  } finally {
    graph.destroy();
  }
});

it('prepares one call-owned read for framing and serialization without changing the source graph', () => {
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    transform: { width: 100, height: 10 },
    children: {
      clipContent: true,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        direction: 'vertical',
        distribution: { mode: 'packed', gap: 0 },
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        sizing: { horizontal: 'fixed', vertical: 'hug' },
      },
    },
  });
  graph.addNode(root);
  for (let index = 0; index < 2; index++)
    graph.addNode(
      createNode('rect', { transform: { width: 100, height: 80 } }),
      root.id,
    );
  const local = new LocalScene(graph);
  const resolution = createNativeSceneComponentContext(graph);
  const before = hashNativeSceneSnapshot(
    encodeNativeSceneSnapshot(graph, graph.getRootIds()),
  );
  const serializer = new DeltaSerializerV2(graph, local, resolution);
  try {
    const result = prepareCandidateRenderGeometryReadWithMetrics(
      graph,
      local,
      constantMetrics(20, 10),
      resolution,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected prepared read');
    expect(result.graph.getNode(root.id)!.components.transform.height).toBe(
      160,
    );
    const mirror = new BoxMirror();
    mirror.apply(serializer.serializeBulk());
    expect(mirror.get(serializer.internedId(root.id))?.h).toBe(160);
    expect(
      hashNativeSceneSnapshot(
        encodeNativeSceneSnapshot(graph, graph.getRootIds()),
      ),
    ).toBe(before);
  } finally {
    serializer.dispose();
    graph.destroy();
  }
});

it.each([
  { mode: 'mutating', width: 200 },
  { mode: 'read-only', width: 200 },
  { mode: 'mutating', width: 200.5 },
  { mode: 'read-only', width: 200.5 },
])(
  'keeps the Fill line contour aligned with the final wire layout through the $mode adapter at width $width',
  ({ mode, width }) => {
    const { graph, instanceIds } = cardDesign(1);
    const parent = createNode('frame', {
      transform: { width: 200, height: 50 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          distribution: { mode: 'packed', gap: 0 },
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    graph.addNode(parent);
    graph.updateComponent(
      parent.id,
      'transform',
      { width },
      { preserveFractionalTransform: true },
    );
    graph.moveNode(instanceIds[0]!, parent.id);
    const line = createNode('line', {
      transform: { width: 10, height: 10 },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
      },
      points: {
        points: [
          [0, 0],
          [10, 10],
        ],
      },
    });
    graph.addNode(line, parent.id);
    const before = hashNativeSceneSnapshot(
      encodeNativeSceneSnapshot(graph, graph.getRootIds()),
    );
    try {
      const prepared =
        mode === 'read-only'
          ? prepareCandidateRenderGeometryReadWithMetrics(
              graph,
              new LocalScene(graph),
              constantMetrics(120, 40),
              createNativeSceneComponentContext(graph),
            )
          : null;
      const result =
        prepared ??
        prepareCandidateRenderGeometryWithMetrics(
          graph,
          constantMetrics(120, 40),
        );
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('expected settled geometry');
      const read = prepared?.ok ? prepared.graph : graph;
      expect(read.getNode(line.id)!.components.transform.width).toBe(
        width - 130,
      );
      expect(read.getNode(line.id)!.components.points!.points).toEqual([
        [0, 0],
        [width - 130, 10],
      ]);
      if (mode === 'read-only')
        expect(
          hashNativeSceneSnapshot(
            encodeNativeSceneSnapshot(graph, graph.getRootIds()),
          ),
        ).toBe(before);
    } finally {
      graph.destroy();
    }
  },
);
