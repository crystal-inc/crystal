import { createTestNode as createNode } from '@repo/engine/testing';
import { DEFAULT_LAYOUT_CONFIG } from '@repo/engine/layout';
import {
  createNativeSceneResourceBundle,
  encodeNativeSceneSnapshot,
  hashNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { expect, it, vi } from 'vitest';
import {
  SceneGeometryProjection,
  type GeometryStage,
} from '../../src/systems/SceneGeometryProjection';
import { prepareCandidateRenderGeometry } from '../../src/render-core/candidateRenderGeometry';
import { createSceneRasterizerForTesting } from '../../src/render-core/createSceneRasterizer';
import type { SceneRasterizerHostFactoryV1 } from '../../src/render-core/candidateRenderHost';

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
        schemaVersion: 1,
        fonts: [],
        images: [],
        variableSets: [],
        variableModes: [],
        variableCollections: [],
        activeVariableModes: [],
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

it('converges geometry before host creation and refuses the final oscillating patch at the 8-pass cap', async () => {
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
        passes: 8,
        stages: ['oscillating-stage'],
      },
    ],
  });
  expect(createSession).not.toHaveBeenCalled();
  expect(observedBaseWidths).toEqual(new Array(8).fill(10));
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
      layout: { ...DEFAULT_LAYOUT_CONFIG, mode: 'horizontal', gap: 20 },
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
    schemaVersion: 1,
    fonts: [],
    images: [],
    variableSets: [],
    variableModes: [],
    variableCollections: [],
    activeVariableModes: [],
  });
  const beforeSnapshot = JSON.stringify(snapshot);
  const beforeResources = JSON.stringify(resources);
  const isolated = createStandaloneSceneGraph();
  const decodedFrame = createNode('frame', {
    transform: { x: 0, y: 0, width: 100, height: 40 },
    children: {
      layout: { ...DEFAULT_LAYOUT_CONFIG, mode: 'horizontal', gap: 20 },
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
      passes: 8,
      stages: ['a-stage', 'z-stage'],
    },
  });
  expect(Object.isFrozen(result)).toBe(true);
  if (!result.ok) {
    expect(Object.isFrozen(result.failure)).toBe(true);
    expect(Object.isFrozen(result.failure.stages)).toBe(true);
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
