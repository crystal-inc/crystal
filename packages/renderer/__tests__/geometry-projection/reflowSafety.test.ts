import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '@repo/engine/testing';
import type { SceneGraphLike } from '@repo/engine/scene';
import { expect, it, vi } from 'vitest';
import {
  createSceneGeometryRequestV1,
  executeSceneGeometryRequestV1,
  GeometryProjectionCache,
  GeometryInvalidInputError,
  GeometryMissingBoundsError,
  SCENE_GEOMETRY_ABI,
  createDefaultGeometryStages,
  isSceneGeometryResultCurrent,
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
  type GeometryStage,
} from '../../src/geometry-projection';
import type { UnwrappedRun } from '../../src/shapes/text/wrap';
import {
  SceneGeometryProjection,
  type GeometryReadView,
} from '../../src/systems/SceneGeometryProjection';

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function environment(stage: GeometryStage): GeometryProjectionEnvironment {
  return {
    createMeasureContext: () => ({
      font: '',
      measureText: (text: string) => ({ width: text.length }),
    }),
    resolveFontCoverageFallback: (runs: readonly UnwrappedRun[]) => [...runs],
    segmentGraphemes: (text: string) => [...text].map((_, index) => index),
    resolveAutoLayoutBaseline: () => undefined,
    compareCodeUnits,
    createStages: () => [stage],
  };
}

function graphWithRoot() {
  const graph = createStandaloneSceneGraph();
  const root = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
  });
  root.id = 'root';
  graph.addNode(root);
  return { graph, root };
}

it('[AL-E2E-SAFE-002][AL-PROPERTY-016] detects a periodic cycle before the cap with a stable canonical cycle path and no document writes', () => {
  const { graph, root } = graphWithRoot();
  const stage: GeometryStage = {
    name: 'period-three',
    project({ read }) {
      const transform = read.getNode(root.id)!.components.transform;
      const width =
        transform.width === 10 ? 20 : transform.width === 20 ? 30 : 10;
      return new Map([[root.id, { transform: { ...transform, width } }]]);
    },
  };
  const request = {
    environment: environment(stage),
    allowedNodeIds: [root.id],
    maxPasses: 16,
    invalidations: [
      {
        nodeId: root.id,
        quantity: 'final-transform' as const,
        reason: 'node-change' as const,
      },
    ],
  };

  const first = projectSceneGeometry(graph, request);
  const second = projectSceneGeometry(graph, {
    ...request,
    invalidations: [request.invalidations[0]!, request.invalidations[0]!],
  });

  expect(first.patches).toEqual([]);
  expect(first.diagnostics).toEqual([
    {
      kind: 'cycle',
      passes: 3,
      stages: ['period-three'],
      affectedNodeIds: [root.id],
      period: 3,
      repeatedAtPass: 0,
      cyclePath: [
        { nodeId: root.id, quantity: 'final-transform' },
        { nodeId: root.id, quantity: 'final-transform' },
      ],
    },
  ]);
  expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  expect(graph.getNode(root.id)?.components.transform.width).toBe(10);
});

it('fails closed when the deterministic semantic task budget is exhausted', () => {
  const { graph, root } = graphWithRoot();
  const project = vi.fn<GeometryStage['project']>(() => new Map());

  const result = projectSceneGeometry(graph, {
    environment: environment({ name: 'budgeted', project }),
    allowedNodeIds: [root.id],
    maxPasses: 8,
    maxTasks: 1,
  });

  expect(result.patches).toEqual([]);
  expect(result.diagnostics).toEqual([
    {
      kind: 'budget-exceeded',
      passes: 1,
      stages: ['budgeted'],
      affectedNodeIds: [root.id],
      executedTaskCount: 0,
      taskCap: 1,
    },
  ]);
  expect(project).not.toHaveBeenCalled();
  expect(graph.getNode(root.id)?.components.transform.width).toBe(10);
});

it('stops full-graph discovery at the task budget before building all quantity tasks', () => {
  const nodeIds = Array.from({ length: 10_000 }, (_, index) => `node-${index}`);
  const source = createNode('rect');
  const getNode = vi.fn((nodeId: string) => ({ ...source, id: nodeId }));
  const read: GeometryReadView = {
    getNode,
    getParentId: () => null,
    getChildIds: () => [],
    getRootIds: () => nodeIds,
  };
  const project = vi.fn<GeometryStage['project']>(() => new Map());

  const result = new SceneGeometryProjection({
    stages: [{ name: 'budgeted', project }],
  }).project(read, { maxTasks: 1 });

  expect(result.patches.size).toBe(0);
  expect(result.diagnostics[0]).toMatchObject({
    kind: 'budget-exceeded',
    executedTaskCount: 0,
    taskCap: 1,
  });
  expect(getNode).toHaveBeenCalledTimes(1);
  expect(project).not.toHaveBeenCalled();

  getNode.mockClear();
  const semantic = new SceneGeometryProjection({
    stages: [{ name: 'semantic-budgeted', project }],
  }).project(read, {
    maxTasks: 1,
    invalidations: [
      {
        nodeId: nodeIds[0]!,
        quantity: 'final-transform',
        reason: 'node-change',
      },
    ],
  });
  expect(semantic.diagnostics[0]?.kind).toBe('budget-exceeded');
  expect(getNode.mock.calls.length).toBeLessThanOrEqual(2);
  expect(project).not.toHaveBeenCalled();

  getNode.mockClear();
  project.mockClear();
  const scopedSemantic = new SceneGeometryProjection({
    stages: [{ name: 'scoped-semantic', project }],
  }).project(read, {
    maxTasks: 10,
    invalidations: [
      {
        nodeId: nodeIds[1]!,
        quantity: 'final-transform',
        reason: 'node-change',
      },
    ],
  });
  expect(scopedSemantic.diagnostics).toEqual([]);
  expect(getNode.mock.calls.length).toBeLessThanOrEqual(4);
  expect(project).toHaveBeenCalledOnce();

  getNode.mockClear();
  project.mockClear();
  const manySeeds = new SceneGeometryProjection({
    stages: [{ name: 'many-seeds-budgeted', project }],
  }).project(read, {
    maxTasks: 10,
    invalidations: nodeIds.map((nodeId) => ({
      nodeId,
      quantity: 'final-transform',
      reason: 'node-change',
    })),
  });
  expect(manySeeds.diagnostics[0]?.kind).toBe('budget-exceeded');
  expect(getNode.mock.calls.length).toBeLessThanOrEqual(2);
  expect(project).not.toHaveBeenCalled();
});

it('settles semantic invalidations immediately when there are no stages', () => {
  const source = createNode('rect');
  const getNode = vi.fn((nodeId: string) => ({ ...source, id: nodeId }));
  const read: GeometryReadView = {
    getNode,
    getParentId: () => null,
    getChildIds: () => [],
    getRootIds: () => ['root'],
  };

  const result = new SceneGeometryProjection({ stages: [] }).project(read, {
    maxTasks: 1,
    invalidations: [
      {
        nodeId: 'root',
        quantity: 'final-transform',
        reason: 'node-change',
      },
    ],
  });

  expect(result).toEqual({
    patches: new Map(),
    passes: 1,
    diagnostics: [],
    stageDurations: [],
  });
  expect(getNode).not.toHaveBeenCalled();
});

it('bounds semantic ancestor discovery before traversing a deep scene', () => {
  const nodeIds = Array.from({ length: 10_000 }, (_, index) => `node-${index}`);
  const source = createNode('rect');
  const getNode = vi.fn((nodeId: string) => ({ ...source, id: nodeId }));
  const read: GeometryReadView = {
    getNode,
    getParentId(nodeId) {
      const index = Number(nodeId.slice('node-'.length));
      return index > 0 ? nodeIds[index - 1]! : null;
    },
    getChildIds: () => [],
    getRootIds: () => [nodeIds[0]!],
  };
  const project = vi.fn<GeometryStage['project']>(() => new Map());

  const result = new SceneGeometryProjection({
    stages: [{ name: 'deep-semantic-budgeted', project }],
  }).project(read, {
    maxTasks: 1,
    invalidations: [
      {
        nodeId: nodeIds.at(-1)!,
        quantity: 'final-transform',
        reason: 'node-change',
      },
    ],
  });

  expect(result.diagnostics[0]?.kind).toBe('budget-exceeded');
  expect(getNode).toHaveBeenCalledTimes(1);
  expect(project).not.toHaveBeenCalled();
});

it('returns bounded, fresh diagnostics and zero writes for stage failures', () => {
  const cases = [
    {
      name: 'invalid input',
      error: new GeometryInvalidInputError([
        { code: 'invalid-value', path: 'container.padding.left' },
      ]),
      kind: 'invalid-input' as const,
    },
    {
      name: 'missing bounds',
      error: new GeometryMissingBoundsError('missing-child'),
      kind: 'missing-bounds' as const,
    },
  ];
  const { graph, root } = graphWithRoot();
  const update = vi.spyOn(graph, 'updateComponent');
  try {
    for (const { name, error, kind } of cases) {
      const project = vi.fn(() => {
        throw error;
      });
      const result = projectSceneGeometry(graph, {
        environment: environment({ name: 'failing-stage', project }),
        allowedNodeIds: [root.id],
        maxPasses: 8,
      });

      expect.soft(project, name).toHaveBeenCalled();
      expect.soft(result.patches, name).toEqual([]);
      expect.soft(result.diagnostics[0], name).toMatchObject({
        kind,
        stages: ['failing-stage'],
        affectedNodeIds:
          kind === 'missing-bounds' ? ['missing-child', root.id] : [root.id],
      });
      expect.soft(update, name).not.toHaveBeenCalled();
    }
  } finally {
    update.mockRestore();
    graph.destroy();
  }
});

it('uses one versioned ABI and fences both revision and generation', () => {
  const { graph, root } = graphWithRoot();
  const result = projectSceneGeometry(graph, {
    environment: environment({ name: 'settled', project: () => new Map() }),
    allowedNodeIds: [root.id],
    maxPasses: 8,
    abi: SCENE_GEOMETRY_ABI,
    sourceRevision: 'document-7',
    sourceGeneration: 4,
    resourceRevision: 'fonts-3',
  });

  expect(result.sourceRevision).toBe('document-7');
  expect(result.sourceGeneration).toBe(4);
  expect(isSceneGeometryResultCurrent(result, 'document-7', 4)).toBe(true);
  expect(isSceneGeometryResultCurrent(result, 'document-7', 5)).toBe(false);
  expect(isSceneGeometryResultCurrent(result, 'document-8', 4)).toBe(false);
});

it('[AL-E2E-SAFE-004] executes cold/warm cache and sync/worker requests identically', () => {
  const { graph, root } = graphWithRoot();
  const second = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10 },
  });
  second.id = 'z-root';
  graph.addNode(second);
  const stage: GeometryStage = {
    name: 'move',
    project({ read, affectedIds }) {
      return new Map(
        [...affectedIds].map((nodeId) => {
          const transform = read.getNode(nodeId)!.components.transform;
          return [nodeId, { transform: { ...transform, x: 5 } }] as const;
        }),
      );
    },
  };
  const request = createSceneGeometryRequestV1(graph, {
    allowedNodeIds: [root.id, second.id],
    maxPasses: 8,
    documentRevision: 'document-9',
    requestGeneration: 2,
    resourceRevision: 'fonts-4',
  });
  const workerRequest = structuredClone(request);
  const runtime = {
    environment: environment(stage),
    resourceRevision: 'fonts-4',
  };

  const sync = executeSceneGeometryRequestV1(request, runtime);
  const worker = executeSceneGeometryRequestV1(workerRequest, {
    ...runtime,
    environment: {
      ...runtime.environment,
      compareCodeUnits: (left, right) => -compareCodeUnits(left, right),
    },
  });

  expect(JSON.stringify(worker)).toBe(JSON.stringify(sync));
  expect(sync).toMatchObject({
    sourceRevision: 'document-9',
    sourceGeneration: 2,
    patches: [
      { nodeId: root.id, transform: { x: 5 } },
      { nodeId: second.id, transform: { x: 5 } },
    ],
  });
  expect(graph.getNode(root.id)?.components.transform.x).toBe(0);

  const cache = new GeometryProjectionCache();
  const projectionRequest = {
    environment: runtime.environment,
    allowedNodeIds: [root.id, second.id],
    maxPasses: 8,
    cache,
    cacheKey: 'safe-004',
  } as const;
  const cold = projectSceneGeometry(graph, {
    ...projectionRequest,
    cache: undefined,
    cacheKey: undefined,
  });
  const warm = projectSceneGeometry(graph, projectionRequest);
  const warmAgain = projectSceneGeometry(graph, projectionRequest);
  expect(warm).toEqual(cold);
  expect(warmAgain).toEqual(cold);
  const bounded = new GeometryProjectionCache(2);
  bounded.set('first', cold);
  bounded.set('second', cold);
  bounded.set('first', cold); // Replacing renews insertion order, as before.
  bounded.set('third', cold);
  expect(bounded.get('first')).toBe(cold);
  expect(bounded.get('second')).toBeUndefined();
  bounded.clear();
  expect(bounded.get('third')).toBeUndefined();
  bounded.set('owned-result', cold);
  bounded.dispose();
  expect(bounded.get('owned-result')).toBeUndefined();
  bounded.set('late-result', cold);
  expect(bounded.get('late-result')).toBeUndefined();
  cache.dispose();
});

it('[AL-E2E-TEXT-004] fails closed when the worker font resource revision differs from the request', () => {
  const { graph, root } = graphWithRoot();
  const project = vi.fn<GeometryStage['project']>(() => new Map());
  const request = createSceneGeometryRequestV1(graph, {
    allowedNodeIds: [root.id],
    maxPasses: 8,
    documentRevision: 12,
    requestGeneration: 3,
    resourceRevision: 'fonts-ready',
  });

  const result = executeSceneGeometryRequestV1(request, {
    environment: environment({ name: 'must-not-run', project }),
    resourceRevision: 'fonts-stale',
  });

  expect(result.patches).toEqual([]);
  expect(result.diagnostics).toEqual([
    {
      kind: 'resource-pending',
      passes: 0,
      stages: [],
      affectedNodeIds: [root.id],
      resourceKeys: ['fonts-ready'],
    },
  ]);
  expect(project).not.toHaveBeenCalled();
});

it('does not reuse a cached plan across distinct same-version graphs', () => {
  const first = graphWithRoot();
  const second = graphWithRoot();
  first.graph.updateComponent(first.root.id, 'transform', { width: 10 });
  second.graph.updateComponent(second.root.id, 'transform', { width: 30 });
  expect(first.graph.getVersion()).toBe(second.graph.getVersion());
  const stage: GeometryStage = {
    name: 'double-width',
    project({ baseRead }) {
      const transform = baseRead.getNode('root')!.components.transform;
      return new Map([
        ['root', { transform: { ...transform, width: transform.width * 2 } }],
      ]);
    },
  };
  const cache = new GeometryProjectionCache();
  const options = {
    environment: environment(stage),
    allowedNodeIds: ['root'],
    maxPasses: 8,
    cache,
    cacheKey: 'shared-caller-key',
  } as const;

  const firstResult = projectSceneGeometry(first.graph, options);
  const secondResult = projectSceneGeometry(second.graph, options);

  expect(firstResult.patches[0]?.transform.width).toBe(20);
  expect(secondResult.patches[0]?.transform.width).toBe(60);
});

it('[AL-E2E-SAFE-007] fails closed before stages when snapshot bounds are absent', () => {
  const { graph, root } = graphWithRoot();
  const project = vi.fn<GeometryStage['project']>(() => new Map());
  const malformed = new Proxy(graph, {
    get(target, property, receiver) {
      if (property !== 'getNode')
        return Reflect.get(target, property, receiver);
      return (nodeId: string) => {
        const node = target.getNode(nodeId);
        return nodeId === root.id && node
          ? {
              ...node,
              components: { ...node.components, transform: undefined },
            }
          : node;
      };
    },
  }) as unknown as SceneGraphLike;

  const result = projectSceneGeometry(malformed, {
    environment: environment({ name: 'must-not-run', project }),
    allowedNodeIds: [root.id],
    maxPasses: 8,
  });

  expect(result.patches).toEqual([]);
  expect(result.diagnostics).toEqual([
    {
      kind: 'missing-bounds',
      passes: 0,
      stages: [],
      affectedNodeIds: [root.id],
    },
  ]);
  expect(project).not.toHaveBeenCalled();
});

it('canonicalizes negative zero at the public plan boundary', () => {
  const { graph, root } = graphWithRoot();
  const result = projectSceneGeometry(graph, {
    environment: environment({
      name: 'canonical-zero',
      project({ read }) {
        const transform = read.getNode(root.id)!.components.transform;
        return new Map([
          [root.id, { transform: { ...transform, x: -0, width: 11 } }],
        ]);
      },
    }),
    allowedNodeIds: [root.id],
    maxPasses: 8,
  });

  expect(result.diagnostics).toEqual([]);
  expect(result.patches[0]?.transform.width).toBe(11);
  expect(Object.is(result.patches[0]?.transform.x, -0)).toBe(false);
});

it('propagates current Flex canonicalization diagnostics through the public result', () => {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    children: {
      flexLayout: {
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 0 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 1_000_000_001, right: 0, bottom: 0, left: 0 },
        strokesIncludedInLayout: true,
      },
    },
  });
  frame.id = 'invalid-flex';
  graph.addNode(frame);
  const projectionEnvironment: GeometryProjectionEnvironment = {
    ...environment({ name: 'unused', project: () => new Map() }),
    createStages: createDefaultGeometryStages,
  };

  const result = projectSceneGeometry(graph, {
    environment: projectionEnvironment,
    allowedNodeIds: [frame.id],
    maxPasses: 8,
  });

  expect(result.patches).toEqual([]);
  expect(result.diagnostics).toMatchObject([
    {
      kind: 'invalid-input',
      stages: ['auto-layout'],
      inputDiagnostics: [
        {
          code: 'invalid-value',
          path: 'invalid-flex.container.padding.top',
        },
      ],
    },
  ]);
});
