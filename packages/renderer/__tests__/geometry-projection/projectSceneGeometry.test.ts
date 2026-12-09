import { textSchema } from '@repo/engine/nodes';
import { createTestNode as createNode } from '@repo/engine/testing';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { prosemirrorJSONToYXmlFragment } from 'y-prosemirror';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultGeometryStages,
  GeometryResourcePendingError,
  isSceneGeometryResultCurrent,
  projectSceneGeometry,
  type GeometryProjectionEnvironment,
  type GeometryStage,
  type TextMeasureContext,
} from '../../src/geometry-projection';
import type { TextLayoutMetricsProvider } from '../../src/text-metrics';
import * as fontRegistry from '../../src/shapes/text/harfbuzzjs/fontRegistry';
import * as coverageCheck from '../../src/shapes/text/harfbuzzjs/coverageCheck';
import * as activeTextLayout from '../../src/render-core/readback/activeTextLayoutSource';
import { setActiveTextLayoutMetricsProvider } from '../../src/text-metrics';
import type { UnwrappedRun } from '../../src/shapes/text/wrap';

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function codePointBoundaries(text: string): readonly number[] {
  const result: number[] = [];
  let offset = 0;
  for (const value of text) {
    result.push(offset);
    offset += value.length;
  }
  return result;
}

function forbiddenAmbientRead(): never {
  throw new Error('ambient facility reached');
}

const ambientPerturbations: readonly {
  readonly name: string;
  readonly perturb: () => void;
}[] = [
  {
    name: 'OffscreenCanvas',
    perturb: () => {
      vi.stubGlobal(
        'OffscreenCanvas',
        class {
          constructor() {
            forbiddenAmbientRead();
          }
        },
      );
    },
  },
  {
    name: 'DOM canvas discovery',
    perturb: () => {
      vi.stubGlobal('OffscreenCanvas', undefined);
      vi.stubGlobal('document', { createElement: forbiddenAmbientRead });
    },
  },
  {
    name: 'Canvas measurement',
    perturb: () => {
      vi.stubGlobal('OffscreenCanvas', undefined);
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
        forbiddenAmbientRead,
      );
    },
  },
  {
    name: 'Intl segmentation',
    perturb: () => {
      vi.stubGlobal('Intl', {
        Segmenter: class {
          constructor() {
            forbiddenAmbientRead();
          }
        },
      });
    },
  },
  {
    name: 'font registry',
    perturb: () => {
      vi.spyOn(fontRegistry, 'getRegistered').mockImplementation(
        forbiddenAmbientRead as never,
      );
      vi.spyOn(fontRegistry, 'getRegisteredAllSubsets').mockImplementation(
        forbiddenAmbientRead as never,
      );
    },
  },
  {
    name: 'HarfBuzz coverage',
    perturb: () => {
      const face = { font: { injected: true } };
      vi.spyOn(fontRegistry, 'getRegistered').mockReturnValue(face as never);
      vi.spyOn(fontRegistry, 'getRegisteredAllSubsets').mockReturnValue([
        face,
      ] as never);
      vi.spyOn(coverageCheck, 'checkCodepointsCovered').mockImplementation(
        forbiddenAmbientRead as never,
      );
    },
  },
  {
    name: 'active text layout source',
    perturb: () => {
      vi.spyOn(
        activeTextLayout,
        'getActiveTextLayoutSource',
      ).mockImplementation(forbiddenAmbientRead);
    },
  },
  {
    name: 'locale collation',
    perturb: () => {
      vi.spyOn(String.prototype, 'localeCompare').mockImplementation(
        forbiddenAmbientRead,
      );
    },
  },
];

/**
 * A deterministic stand-in for the canonical text authority. Every text node
 * measures 26 × 10 with a 10px first line — the numbers matter only in that
 * they are FIXED, so a projection's output depends on the explicit environment
 * and on nothing ambient.
 */
function stubTextLayoutMetrics(
  onMeasure?: () => void,
): TextLayoutMetricsProvider {
  const ids = new Map<string, number>();
  return {
    internFont: (family, weight, italic) => {
      const key = `${family}:${weight}:${italic}`;
      if (!ids.has(key)) ids.set(key, ids.size);
      return ids.get(key)!;
    },
    measureText: (request) => {
      onMeasure?.();
      return {
        revision: request.revision,
        logicalSize: { width: 26, height: 10 },
        firstLine: { blockSize: 10, baselineFromTop: 8 },
      };
    },
  };
}

function makeEnvironment(
  overrides: Partial<GeometryProjectionEnvironment> = {},
): GeometryProjectionEnvironment {
  return Object.freeze({
    createMeasureContext: (): TextMeasureContext => ({
      font: '',
      measureText: (text) => ({ width: text.length * 10 }),
    }),
    resolveFontCoverageFallback: (runs: readonly UnwrappedRun[]) => [...runs],
    segmentGraphemes: codePointBoundaries,
    resolveAutoLayoutBaseline: () => undefined,
    compareCodeUnits,
    createStages: createDefaultGeometryStages,
    ...overrides,
  });
}

function writeText(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  id: string,
  value: string,
  marks: readonly { readonly type: string; readonly attrs: object }[] = [],
): void {
  const node = graph.getNode(id);
  if (!node?.components.text) throw new Error(`Expected text node ${id}`);
  const fragment = node.components.text.doc;
  while (fragment.length > 0) fragment.delete(0);
  const text =
    value.length === 0
      ? []
      : [
          textSchema.text(
            value,
            marks.map((mark) =>
              textSchema.marks[mark.type]!.create(mark.attrs),
            ),
          ),
        ];
  const doc = textSchema.nodes.doc!.create(null, [
    textSchema.nodes.paragraph!.create(null, text),
  ]);
  prosemirrorJSONToYXmlFragment(textSchema, doc.toJSON(), fragment);
}

afterEach(() => {
  setActiveTextLayoutMetricsProvider(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe('projectSceneGeometry', () => {
  it.each(['path', 'line'] as const)(
    'returns a transform-only plan for a resized %s',
    (type) => {
      const graph = createStandaloneSceneGraph();
      const node = createNode(type, {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      graph.addNode(node);
      const stage: GeometryStage = {
        name: 'resize',
        project: ({ read }) =>
          new Map([
            [
              node.id,
              {
                transform: {
                  ...read.getNode(node.id)!.components.transform,
                  width: 20,
                },
              },
            ],
          ]),
      };
      const result = projectSceneGeometry(graph, {
        environment: makeEnvironment({ createStages: () => [stage] }),
        allowedNodeIds: [node.id],
        maxPasses: 3,
      });
      expect(result.diagnostics).toEqual([]);
      expect(result.patches).toEqual([
        {
          nodeId: node.id,
          transform: { x: 0, y: 0, width: 20, height: 10, rotation: 0 },
        },
      ]);
      expect(graph.getNode(node.id)?.components.transform.width).toBe(10);
    },
  );

  it('keeps an explicit projection unchanged when it has no canonical text metrics authority', () => {
    const graph = createStandaloneSceneGraph();
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 73, height: 29 },
    });
    text.id = 'text';
    graph.addNode(text);
    writeText(graph, text.id, 'Canonical metrics only');

    setActiveTextLayoutMetricsProvider(stubTextLayoutMetrics());
    const environment: GeometryProjectionEnvironment = makeEnvironment();

    const result = projectSceneGeometry(graph, {
      environment,
      allowedNodeIds: [text.id],
      maxPasses: 2,
    });

    expect(result).toEqual({
      patches: [],
      passes: 1,
      diagnostics: [],
    });
  });

  it('uses the explicit metric, coverage, segmentation, baseline, ordering, and exact stage environment', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 80, height: 40 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          alignment: { horizontal: 'start', vertical: 'baseline' },
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    frame.id = 'frame';
    const first = createNode('text', {
      transform: { x: 0, y: 0, width: 1, height: 1 },
    });
    first.id = 'z-text';
    const second = createNode('text', {
      transform: { x: 0, y: 0, width: 1, height: 1 },
    });
    second.id = 'a-text';
    graph.addNode(frame);
    graph.addNode(first, frame.id);
    graph.addNode(second, frame.id);
    writeText(graph, first.id, 'AB', [
      { type: 'letterSpacing', attrs: { value: { unit: 'px', value: 7 } } },
    ]);
    writeText(graph, second.id, 'C');

    const calls: string[] = [];
    const textLayoutMetrics = stubTextLayoutMetrics(() =>
      calls.push('metrics'),
    );
    const environment = makeEnvironment({
      createMeasureContext: () => {
        calls.push('measure');
        return {
          font: '',
          measureText(text) {
            return {
              width: text.length * (this.font.includes('Injected') ? 13 : 101),
            };
          },
        };
      },
      resolveFontCoverageFallback: (runs) => {
        calls.push('coverage');
        return runs.map((run) => ({ ...run, fontFamily: 'Injected' }));
      },
      segmentGraphemes: (text) => {
        calls.push(`segment:${text}`);
        return text.length === 0 ? [] : [0];
      },
      resolveAutoLayoutBaseline: (node) => {
        calls.push(`baseline:${node.id}`);
        return node.id === first.id ? 3 : 9;
      },
      compareCodeUnits: (left, right) => {
        calls.push(`compare:${left}:${right}`);
        return compareCodeUnits(right, left);
      },
      createStages: (explicitEnvironment) => {
        calls.push('stages');
        return createDefaultGeometryStages(explicitEnvironment);
      },
    });

    const result = projectSceneGeometry(graph, {
      environment,
      textLayoutMetrics,
      allowedNodeIds: [frame.id, first.id, second.id],
      maxPasses: 8,
    });

    expect(result.diagnostics).toEqual([]);
    expect(calls).toContain('stages');
    // Text intrinsic sizing goes through the environment's own metrics
    // authority — not through `createMeasureContext` / coverage fallback /
    // grapheme segmentation, which the default stages no longer reach (they
    // remain the environment's contract for `resolveTextFirstLineBaseline`).
    expect(calls).toContain('metrics');
    expect(calls).toContain('baseline:z-text');
    expect(calls).toContain('baseline:a-text');
    expect(calls.some((call) => call.startsWith('compare:'))).toBe(true);
    expect(result.patches.map((patch) => patch.nodeId)).toEqual([
      'z-text',
      'a-text',
    ]);
    expect(
      result.patches.find((patch) => patch.nodeId === first.id)?.transform,
    ).toMatchObject({ width: 26 });
  });

  it('presents a closed generated-only view with foreign parents and children absent', () => {
    const graph = createStandaloneSceneGraph();
    const host = createNode('frame', {
      transform: { x: 0, y: 0, width: 500, height: 500 },
    });
    host.id = 'host';
    const candidate = createNode('frame', {
      transform: { x: 5, y: 6, width: 100, height: 100 },
    });
    candidate.id = 'candidate';
    const generatedChild = createNode('rect', {
      transform: { x: 1, y: 2, width: 10, height: 10 },
    });
    generatedChild.id = 'generated-child';
    const foreignChild = createNode('rect', {
      transform: { x: 3, y: 4, width: 20, height: 20 },
    });
    foreignChild.id = 'foreign-child';
    graph.addNode(host);
    graph.addNode(candidate, host.id);
    graph.addNode(generatedChild, candidate.id);
    graph.addNode(foreignChild, candidate.id);
    const observations: unknown[] = [];
    const inspectingStage: GeometryStage = {
      name: 'inspect-closed-view',
      project({ read }) {
        observations.push({
          host: read.getNode(host.id),
          candidateParent: read.getNode(candidate.id)?.parentId,
          candidateChildren: read.getChildIds(candidate.id),
          roots: read.getRootIds(),
        });
        const transform = read.getNode(generatedChild.id)!.components.transform;
        return new Map([
          [generatedChild.id, { transform: { ...transform, width: 25 } }],
        ]);
      },
    };

    const result = projectSceneGeometry(graph, {
      environment: makeEnvironment({ createStages: () => [inspectingStage] }),
      allowedNodeIds: [candidate.id, generatedChild.id],
      maxPasses: 3,
    });

    expect(observations[0]).toEqual({
      host: undefined,
      candidateParent: null,
      candidateChildren: [generatedChild.id],
      roots: [candidate.id],
    });
    expect(result.patches).toEqual([
      {
        nodeId: generatedChild.id,
        transform: { x: 1, y: 2, width: 25, height: 10, rotation: 0 },
      },
    ]);
    expect(graph.getNode(generatedChild.id)?.components.transform.width).toBe(
      10,
    );
  });

  it('normalizes complete patches in explicit code-unit order', () => {
    const graph = createStandaloneSceneGraph();
    for (const id of ['b', 'a']) {
      const node = createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10 },
      });
      node.id = id;
      graph.addNode(node);
    }
    const stage: GeometryStage = {
      name: 'unordered',
      project({ baseRead }) {
        return new Map(
          ['b', 'a'].map((id) => {
            const transform = baseRead.getNode(id)!.components.transform;
            return [id, { transform: { ...transform, width: 20 } }] as const;
          }),
        );
      },
    };

    const result = projectSceneGeometry(graph, {
      environment: makeEnvironment({ createStages: () => [stage] }),
      allowedNodeIds: ['b', 'a'],
      maxPasses: 2,
    });

    expect(result.patches.map((patch) => patch.nodeId)).toEqual(['a', 'b']);
    expect(result.patches.map(({ transform }) => transform.width)).toEqual([
      20, 20,
    ]);
  });

  it('uses the exact five-stage factory order', () => {
    const environment = makeEnvironment();

    expect(
      createDefaultGeometryStages(environment).map((stage) => stage.name),
    ).toEqual([
      'text-intrinsic',
      'auto-layout',
      'group-resize',
      'constraints',
      'auto-fit',
    ]);
  });

  it('fails closed for invalid stage patches without writing the source graph', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10 },
    });
    root.id = 'root';
    graph.addNode(root);
    const invalidPatches = [
      {
        name: 'foreign node',
        patch: new Map([
          [
            'foreign',
            { transform: { x: 0, y: 0, width: 20, height: 10, rotation: 0 } },
          ],
        ]),
      },
      {
        name: 'non-transform component',
        patch: new Map([['root', { appearance: { opacity: 0.5 } }]]),
      },
      {
        name: 'partial transform',
        patch: new Map([['root', { transform: { width: 20 } }]]),
      },
      {
        name: 'non-finite transform',
        patch: new Map([
          [
            'root',
            {
              transform: {
                x: 0,
                y: 0,
                width: Number.NaN,
                height: 10,
                rotation: 0,
              },
            },
          ],
        ]),
      },
    ];
    let nextPatch: unknown;
    const request = {
      environment: makeEnvironment({
        createStages: () => [
          {
            name: 'invalid-patch-source',
            project: () => nextPatch as never,
          },
        ],
      }),
      allowedNodeIds: [root.id],
      maxPasses: 2,
    };
    for (const { name, patch } of invalidPatches) {
      nextPatch = patch;
      expect(projectSceneGeometry(graph, request), name).toEqual({
        patches: [],
        passes: 1,
        diagnostics: [
          {
            kind: 'invalid-patch',
            passes: 1,
            stages: [],
            affectedNodeIds: [patch.keys().next().value],
          },
        ],
      });
      expect(graph.getNode(root.id)?.components.transform.width, name).toBe(10);
    }
  });

  it('fails closed when a periodic plan repeats with bounded diagnostics and no returned or written patch', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10 },
    });
    root.id = 'root';
    graph.addNode(root);
    const update = vi.spyOn(graph, 'updateComponent');
    const stage: GeometryStage = {
      name: 'oscillating-stage-with-an-unbounded-host-suffix-that-must-not-leak',
      project({ read }) {
        const transform = read.getNode(root.id)!.components.transform;
        return new Map([
          [
            root.id,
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

    const result = projectSceneGeometry(graph, {
      environment: makeEnvironment({ createStages: () => [stage] }),
      allowedNodeIds: [root.id],
      maxPasses: 3,
    });

    expect(result).toEqual({
      patches: [],
      passes: 2,
      diagnostics: [
        {
          kind: 'cycle',
          passes: 2,
          stages: [
            'oscillating-stage-with-an-unbounded-host-suffix-that-must-not-leak',
          ],
          affectedNodeIds: [root.id],
          period: 2,
          repeatedAtPass: 0,
          cyclePath: [
            { nodeId: root.id, quantity: 'final-transform' },
            { nodeId: root.id, quantity: 'final-transform' },
          ],
        },
      ],
    });
    expect(update).not.toHaveBeenCalled();
    expect(graph.getNode(root.id)?.components.transform.width).toBe(10);
  });

  it('returns no provisional plan when a measurement resource is pending', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    root.id = 'pending-root';
    graph.addNode(root);
    const stage: GeometryStage = {
      name: 'text-measurement',
      project() {
        throw new GeometryResourcePendingError('font:Inter:400:normal');
      },
    };

    const result = projectSceneGeometry(graph, {
      environment: makeEnvironment({ createStages: () => [stage] }),
      allowedNodeIds: [root.id],
      maxPasses: 8,
    });

    expect(result).toEqual({
      patches: [],
      passes: 1,
      diagnostics: [
        {
          kind: 'resource-pending',
          passes: 1,
          stages: ['text-measurement'],
          affectedNodeIds: [root.id],
          resourceKeys: ['font:Inter:400:normal'],
        },
      ],
    });
  });

  it('carries a revision token that rejects an older completed candidate', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    graph.addNode(root);
    const request = {
      environment: makeEnvironment(),
      allowedNodeIds: [root.id],
      maxPasses: 8,
    } as const;

    const older = projectSceneGeometry(graph, {
      ...request,
      sourceRevision: 7,
    });
    const newer = projectSceneGeometry(graph, {
      ...request,
      sourceRevision: 8,
    });

    expect(older.sourceRevision).toBe(7);
    expect(isSceneGeometryResultCurrent(older, 8)).toBe(false);
    expect(isSceneGeometryResultCurrent(newer, 8)).toBe(true);
  });

  it('projects the same authored text under each forbidden ambient perturbation', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 200, height: 50 },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'horizontal',
          alignment: { horizontal: 'start', vertical: 'baseline' },
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
        },
      },
    });
    frame.id = 'frame';
    const text = createNode('text', {
      transform: { x: 0, y: 0, width: 1, height: 1 },
    });
    text.id = 'text';
    const sibling = createNode('text', {
      transform: { x: 0, y: 0, width: 1, height: 1 },
    });
    sibling.id = 'sibling';
    graph.addNode(frame);
    graph.addNode(text, frame.id);
    graph.addNode(sibling, frame.id);
    writeText(graph, text.id, 'A😀B', [
      { type: 'letterSpacing', attrs: { value: { unit: 'px', value: 7 } } },
    ]);
    writeText(graph, sibling.id, 'S');
    const environment = makeEnvironment({
      segmentGraphemes: (value) => (value.length === 0 ? [] : [0]),
      resolveAutoLayoutBaseline: () => 8,
    });
    const request = {
      environment,
      allowedNodeIds: [frame.id, text.id, sibling.id],
      maxPasses: 8,
    } as const;
    const before = projectSceneGeometry(graph, request);
    for (const { name, perturb } of ambientPerturbations) {
      try {
        perturb();
        expect(projectSceneGeometry(graph, request), name).toEqual(before);
      } finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
      }
    }
  });

  it('rejects an allowed-id set containing a missing or duplicate node before projection', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    root.id = 'root';
    graph.addNode(root);
    const createStages = vi.fn(() => []);
    const environment = makeEnvironment({ createStages });

    expect(() =>
      projectSceneGeometry(graph, {
        environment,
        allowedNodeIds: [root.id, root.id],
        maxPasses: 2,
      }),
    ).toThrow('unique');
    expect(() =>
      projectSceneGeometry(graph, {
        environment,
        allowedNodeIds: [root.id, 'missing'],
        maxPasses: 2,
      }),
    ).toThrow('missing');
    expect(createStages).not.toHaveBeenCalled();
  });

  it('snapshots caller-owned environment stage arrays before executing them', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    root.id = 'root';
    graph.addNode(root);
    const calls: string[] = [];
    const injectedStages: GeometryStage[] = [];
    const first: GeometryStage = {
      name: 'first',
      project() {
        calls.push('first');
        injectedStages.push({
          name: 'late',
          project() {
            calls.push('late');
            return new Map();
          },
        });
        return new Map();
      },
    };
    injectedStages.push(first);
    const environment = makeEnvironment({ createStages: () => injectedStages });
    const projection = projectSceneGeometry(graph, {
      environment,
      allowedNodeIds: [root.id],
      maxPasses: 2,
    });

    expect(projection.diagnostics).toEqual([]);
    expect(calls).toEqual(['first']);
  });

  it('fails closed for malformed stage plans without writing the source graph', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10 },
    });
    root.id = 'root';
    graph.addNode(root);
    const malformedPlans = [
      { name: 'null', value: null, affectedNodeIds: ['<invalid-stage-plan>'] },
      {
        name: 'non-string id',
        value: new Map([
          [
            42,
            {
              transform: { x: 0, y: 0, width: 20, height: 10, rotation: 0 },
            },
          ],
        ]),
        affectedNodeIds: ['<invalid-node-id>'],
      },
      {
        name: 'plain non-Map iterable authority',
        value: {
          [Symbol.iterator]: () =>
            [
              [
                'root',
                {
                  transform: { x: 0, y: 0, width: 20, height: 10, rotation: 0 },
                },
              ],
            ][Symbol.iterator](),
        },
        affectedNodeIds: ['<invalid-stage-plan>'],
      },
      {
        name: 'proxied Map authority',
        value: new Proxy(new Map(), {}),
        affectedNodeIds: ['<invalid-stage-plan>'],
      },
      {
        name: 'plan larger than the allowed authority',
        value: new Map([
          [
            'root',
            {
              transform: { x: 0, y: 0, width: 20, height: 10, rotation: 0 },
            },
          ],
          [
            'foreign',
            {
              transform: { x: 0, y: 0, width: 20, height: 10, rotation: 0 },
            },
          ],
        ]),
        affectedNodeIds: ['<invalid-stage-plan>'],
      },
      {
        name: 'non-plain patch',
        value: new Map([
          [
            'root',
            Object.assign(Object.create({ inherited: true }), {
              transform: { x: 0, y: 0, width: 20, height: 10, rotation: 0 },
            }),
          ],
        ]),
        affectedNodeIds: ['root'],
      },
    ];
    let nextPlan: unknown;
    const request = {
      environment: makeEnvironment({
        createStages: () => [
          {
            name: 'malformed-plan',
            project: () => nextPlan as never,
          },
        ],
      }),
      allowedNodeIds: [root.id],
      maxPasses: 2,
    };
    for (const { name, value, affectedNodeIds } of malformedPlans) {
      nextPlan = value;
      expect(projectSceneGeometry(graph, request), name).toEqual({
        patches: [],
        passes: 1,
        diagnostics: [
          { kind: 'invalid-patch', passes: 1, stages: [], affectedNodeIds },
        ],
      });
      expect(graph.getNode(root.id)?.components.transform.width, name).toBe(10);
    }
  });

  it('rejects a guarded infinite iterable without consulting its iterator', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    root.id = 'root';
    graph.addNode(root);
    const iteratorConsulted = new Error('untrusted iterator consulted');
    const infinite = {
      [Symbol.iterator]() {
        let calls = 0;
        return {
          next() {
            calls += 1;
            if (calls > 4) throw iteratorConsulted;
            return {
              done: false,
              value: [
                root.id,
                {
                  transform: { x: 0, y: 0, width: 20, height: 10, rotation: 0 },
                },
              ],
            };
          },
        };
      },
    };
    const stage: GeometryStage = {
      name: 'infinite-iterable',
      project: () => infinite as never,
    };

    expect(
      projectSceneGeometry(graph, {
        environment: makeEnvironment({ createStages: () => [stage] }),
        allowedNodeIds: [root.id],
        maxPasses: 2,
      }),
    ).toEqual({
      patches: [],
      passes: 1,
      diagnostics: [
        {
          kind: 'invalid-patch',
          passes: 1,
          stages: [],
          affectedNodeIds: ['<invalid-stage-plan>'],
        },
      ],
    });
  });

  it('uses intrinsic Map entries instead of caller-overridden iteration', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10 },
    });
    root.id = 'root';
    graph.addNode(root);
    const plan = new Map([
      [
        root.id,
        {
          transform: { x: 0, y: 0, width: 20, height: 10, rotation: 0 },
        },
      ],
    ]);
    Object.defineProperties(plan, {
      entries: {
        value: () => {
          throw new Error('entries override used');
        },
      },
      [Symbol.iterator]: {
        value() {
          let calls = 0;
          return {
            next() {
              calls += 1;
              if (calls > 4) throw new Error('iterator override used');
              return { done: false, value: [...plan.values()][0] };
            },
          };
        },
      },
    });
    const stage: GeometryStage = {
      name: 'trusted-map-intrinsics',
      project: () => plan,
    };

    const result = projectSceneGeometry(graph, {
      environment: makeEnvironment({ createStages: () => [stage] }),
      allowedNodeIds: [root.id],
      maxPasses: 2,
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.patches[0]?.transform.width).toBe(20);
  });

  it('propagates a trusted stage exception unchanged without writing the graph', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10 },
    });
    root.id = 'root';
    graph.addNode(root);
    const failure = new Error('trusted stage failed');
    const stage: GeometryStage = {
      name: 'trusted-throw',
      project() {
        throw failure;
      },
    };

    let observed: unknown;
    try {
      projectSceneGeometry(graph, {
        environment: makeEnvironment({ createStages: () => [stage] }),
        allowedNodeIds: [root.id],
        maxPasses: 2,
      });
    } catch (error) {
      observed = error;
    }
    expect(observed).toBe(failure);
    expect(graph.getNode(root.id)?.components.transform.width).toBe(10);
  });

  it('owns a single isolated rich-text document for all paragraphs of a projection', () => {
    const graph = createStandaloneSceneGraph();
    const ids = Array.from({ length: 32 }, (_, i) => {
      const node = createNode('text');
      graph.addNode(node);
      writeText(graph, node.id, 'paragraph ' + i);
      return node.id;
    });
    const sourceReads = vi.spyOn(graph, 'getNode');
    const docs = new Set();
    const stage: GeometryStage = {
      name: 'read-owned-paragraphs',
      project({ read }) {
        expect(sourceReads).toHaveBeenCalledTimes(ids.length);
        writeText(graph, ids[0]!, 'changed in live graph');
        for (const id of ids) {
          const body = read.getNode(id)!.components.text!.doc;
          docs.add(body.doc);
          expect(body.toString()).toContain('paragraph ');
          body.delete(0, 1);
        }
        return new Map();
      },
    };
    const result = projectSceneGeometry(graph, {
      allowedNodeIds: ids,
      environment: makeEnvironment({ createStages: () => [stage] }),
      maxPasses: 2,
    });
    expect(result.diagnostics).toEqual([]);
    expect(docs.size).toBe(1);
    expect(graph.getNode(ids[0]!)!.components.text!.doc.toString()).toContain(
      'changed in live graph',
    );
    expect(graph.getNode(ids[1]!)!.components.text!.doc.toString()).toContain(
      'paragraph 1',
    );
  });

  it('snapshots cloned parent and child topology before caller stages mutate the source graph', () => {
    const graph = createStandaloneSceneGraph();
    const firstParent = createNode('frame');
    firstParent.id = 'first-parent';
    const secondParent = createNode('frame');
    secondParent.id = 'second-parent';
    const child = createNode('rect');
    child.id = 'child';
    const removed = createNode('rect');
    removed.id = 'removed';
    graph.addNode(firstParent);
    graph.addNode(secondParent);
    graph.addNode(child, firstParent.id);
    graph.addNode(removed, firstParent.id);
    const observations: unknown[] = [];
    const mutateSource: GeometryStage = {
      name: 'caller-source-mutation',
      project() {
        graph.moveNode(child.id, secondParent.id);
        const late = createNode('rect');
        late.id = 'late';
        graph.addNode(late, firstParent.id);
        graph.removeNode(removed.id);
        return new Map();
      },
    };
    const inspectSnapshot: GeometryStage = {
      name: 'inspect-snapshot',
      project({ read }) {
        const firstChildren = read.getChildIds(firstParent.id);
        (firstChildren as string[]).push('caller-local-mutation');
        observations.push({
          childParent: read.getNode(child.id)?.parentId,
          removedParent: read.getNode(removed.id)?.parentId,
          firstChildren: read.getChildIds(firstParent.id),
          secondChildren: read.getChildIds(secondParent.id),
          late: read.getNode('late'),
        });
        return new Map();
      },
    };

    const result = projectSceneGeometry(graph, {
      environment: makeEnvironment({
        createStages: () => [mutateSource, inspectSnapshot],
      }),
      allowedNodeIds: [firstParent.id, secondParent.id, child.id, removed.id],
      maxPasses: 2,
    });

    expect(result.diagnostics).toEqual([]);
    expect(observations).toEqual([
      {
        childParent: firstParent.id,
        removedParent: firstParent.id,
        firstChildren: [child.id, removed.id],
        secondChildren: [],
        late: undefined,
      },
    ]);
    // These changes are deliberately made by the caller-owned test stage,
    // not by projectSceneGeometry itself; existing purity tests cover the API.
    expect(graph.getNode(child.id)?.parentId).toBe(secondParent.id);
    expect(graph.getNode(removed.id)).toBeUndefined();
  });

  it('passes the exact explicit environment on the canonical stage context', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    root.id = 'root';
    graph.addNode(root);
    let observed: unknown;
    const stage: GeometryStage = {
      name: 'observe-environment',
      project(context) {
        observed = Reflect.get(context, 'environment');
        return new Map();
      },
    };
    const environment = makeEnvironment({ createStages: () => [stage] });

    projectSceneGeometry(graph, {
      environment,
      allowedNodeIds: [root.id],
      maxPasses: 2,
    });

    expect(observed).toBe(environment);
  });

  it('accepts exactly 64 valid stages and rejects the 65th', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    root.id = 'root';
    graph.addNode(root);
    const stages = Array.from(
      { length: 64 },
      (_, index): GeometryStage => ({
        name: `stage-${index}`,
        project: () => new Map(),
      }),
    );

    expect(() =>
      projectSceneGeometry(graph, {
        environment: makeEnvironment({ createStages: () => stages }),
        allowedNodeIds: [root.id],
        maxPasses: 2,
      }),
    ).not.toThrow();
    expect(() =>
      projectSceneGeometry(graph, {
        environment: makeEnvironment({
          createStages: () => [
            ...stages,
            {
              name: 'stage-64',
              project: () => new Map(),
            },
          ],
        }),
        allowedNodeIds: [root.id],
        maxPasses: 2,
      }),
    ).toThrow('at most 64 stages');
  });

  it('rejects invalid stage definitions with bounded operational errors', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    root.id = 'root';
    graph.addNode(root);
    const invalidFactories = [
      {
        name: 'non-array factory result',
        stages: null,
        message: 'must return an array',
      },
      {
        name: 'empty stage name',
        stages: [{ name: '', project: () => new Map() }],
        message: 'stage name',
      },
      {
        name: 'overlong stage name',
        stages: [{ name: 's'.repeat(257), project: () => new Map() }],
        message: 'stage name',
      },
      {
        name: 'duplicate stage name',
        stages: [
          { name: 'same', project: () => new Map() },
          { name: 'same', project: () => new Map() },
        ],
        message: 'unique',
      },
      {
        name: 'non-callable project',
        stages: [{ name: 'bad-project', project: null }],
        message: 'callable',
      },
    ];
    let nextStages: unknown;
    const request = {
      environment: makeEnvironment({ createStages: () => nextStages as never }),
      allowedNodeIds: [root.id],
      maxPasses: 2,
    };
    for (const { name, stages, message } of invalidFactories) {
      nextStages = stages;
      expect(() => projectSceneGeometry(graph, request), name).toThrow(message);
    }
  });

  it('accepts maxPasses 64 and rejects 65 before invoking the stage factory', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('rect');
    root.id = 'root';
    graph.addNode(root);
    const acceptedFactory = vi.fn(() => []);

    expect(() =>
      projectSceneGeometry(graph, {
        environment: makeEnvironment({ createStages: acceptedFactory }),
        allowedNodeIds: [root.id],
        maxPasses: 64,
      }),
    ).not.toThrow();
    expect(acceptedFactory).toHaveBeenCalledOnce();
    const rejectedFactory = vi.fn(() => []);
    expect(() =>
      projectSceneGeometry(graph, {
        environment: makeEnvironment({ createStages: rejectedFactory }),
        allowedNodeIds: [root.id],
        maxPasses: 65,
      }),
    ).toThrow('maxPasses must be at most 64');
    expect(rejectedFactory).not.toHaveBeenCalled();
  });

  it('accepts 10,000 allowed ids and rejects 10,001 before reading the graph', () => {
    const source = createNode('rect');
    source.id = 'shared-source';
    const acceptedIds = Array.from(
      { length: 10_000 },
      (_, index) => `node-${index}`,
    );
    const acceptedGraph = {
      getNode: () => source,
      getChildIds: () => [],
    } as unknown as Parameters<typeof projectSceneGeometry>[0];
    expect(() =>
      projectSceneGeometry(acceptedGraph, {
        environment: makeEnvironment({ createStages: () => [] }),
        allowedNodeIds: acceptedIds,
        maxPasses: 1,
      }),
    ).not.toThrow();

    const graphRead = vi.fn(() => {
      throw new Error('graph read before authority bound');
    });
    const rejectedFactory = vi.fn(() => []);
    const rejectedGraph = {
      getNode: graphRead,
      getChildIds: () => [],
    } as unknown as Parameters<typeof projectSceneGeometry>[0];
    expect(() =>
      projectSceneGeometry(rejectedGraph, {
        environment: makeEnvironment({ createStages: rejectedFactory }),
        allowedNodeIds: [...acceptedIds, 'node-10000'],
        maxPasses: 1,
      }),
    ).toThrow('allowedNodeIds must contain at most 10000 ids');
    expect(graphRead).not.toHaveBeenCalled();
    expect(rejectedFactory).not.toHaveBeenCalled();
  });

  it('lets an off-frame caller raise the node bound up to 100,000, and no further', () => {
    const source = createNode('rect');
    source.id = 'shared-source';
    const graph = {
      getNode: () => source,
      getChildIds: () => [],
    } as unknown as Parameters<typeof projectSceneGeometry>[0];
    const ids = (count: number) =>
      Array.from({ length: count }, (_, index) => `node-${index}`);
    const project = (allowedNodeIds: readonly string[], maxNodes?: number) =>
      projectSceneGeometry(graph, {
        environment: makeEnvironment({ createStages: () => [] }),
        allowedNodeIds,
        ...(maxNodes === undefined ? {} : { maxNodes }),
        maxPasses: 1,
      });

    expect(() => project(ids(14_623), 20_000)).not.toThrow();
    expect(() => project(ids(20_001), 20_000)).toThrow(
      'allowedNodeIds must contain at most 20000 ids',
    );
    expect(() => project(ids(1), 100_001)).toThrow(
      'maxNodes must be an integer from 1 to 100000',
    );
    expect(() => project(ids(1), 0)).toThrow(
      'maxNodes must be an integer from 1 to 100000',
    );
  });
});
