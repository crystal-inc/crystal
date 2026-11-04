import { afterEach, describe, expect, it } from 'vitest';
import { createTestComponentIndex, createTestNode } from '@repo/engine/testing';
import { setPlainTextOnYFragment } from '@repo/engine/nodes';
import { LocalScene, componentLayerId } from '@repo/engine/scene';
import { effectiveSceneGraph } from '../../src/rendering/helpers/effectiveSceneGraph';
import { MAX_SYNC_TEXT_MEASUREMENT_BYTES } from '../../src/text-metrics/types';
import { cardDesign } from '../render-core/delta/_instanceTextDesign';
import {
  SceneGeometryProjection,
  projectCommitGeometry,
  projectEditGeometry,
} from '../../src/systems/SceneGeometryProjection';
import { projectWireAutoLayout } from '../../src/render-core/delta/projectWireAutoLayout';
import { createInstanceTextLayoutProjection } from '../../src/systems/sceneGeometry/instanceTextLayoutProjection';
import {
  setActiveTextLayoutMetricsProvider,
  type TextLayoutMetricsProvider,
} from '../../src/text-metrics';

import { testCanvasStateProvider } from '../interactions/_testCanvasStateProvider';

afterEach(() => setActiveTextLayoutMetricsProvider(null));

const metrics: TextLayoutMetricsProvider = {
  internFont: () => 1,
  measureText: ({ revision, document }) => ({
    revision,
    logicalSize: new TextDecoder().decode(document).includes('override')
      ? { width: 120, height: 40 }
      : { width: 20, height: 10 },
    firstLine: { blockSize: 20, baselineFromTop: 15 },
  }),
};

describe('scene and painted instance text geometry', () => {
  it('settles unchanged source text before reserving five three-text class rows, sharing its physical measurement', () => {
    const names = [
      'TRÓJBÓJ',
      'STRONGMAN',
      'RWANIE I PODRZUT',
      'KETTLEBELL',
      'MOBILNOŚĆ',
    ];
    const { graph, columnId, instanceIds } = cardDesign(5, {
      inColumn: true,
      overrideFor: (index) => names[index]!,
    });
    const root = graph.getNode('variant')!;
    graph.updateComponent('variant', 'transform', { width: 800, height: 120 });
    graph.updateComponent('variant', 'children', {
      ...root.components.children!,
      flexLayout: {
        ...root.components.children!.flexLayout!,
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        padding: { top: 32, right: 0, bottom: 32, left: 0 },
        distribution: { mode: 'packed', gap: 32 },
      },
    });
    graph.updateComponent('label', 'transform', { width: 300, height: 58 });
    graph.updateComponent('label', 'text', { autoResize: 'auto-height' });
    setPlainTextOnYFragment(
      graph.getNode('label')!.components.text!.doc,
      names[0]!,
    );
    for (const id of instanceIds)
      graph.updateComponent(id, 'transform', { width: 800, height: 138 });
    graph.updateComponent(instanceIds[0]!, 'instanceOverrides', {
      properties: [],
    });
    for (const [id, width, height, content] of [
      ['desc', 280, 48, 'Base class description'],
      ['time', 160, 24, 'PN / ŚR / PT · 18:00'],
    ] as const) {
      const text = createTestNode('text', {
        componentLayer: { id: componentLayerId(id) },
        transform: { width, height },
      });
      text.id = id;
      text.components.text!.autoResize = 'auto-height';
      setPlainTextOnYFragment(text.components.text!.doc, content);
      graph.addNode(text, root.id);
    }
    const requests: string[] = [];
    const provider: TextLayoutMetricsProvider = {
      internFont: () => 1,
      measureText: (request) => {
        requests.push(request.nodeId);
        const content = new TextDecoder().decode(request.document);
        const height = content.includes(names[2]!)
          ? 117
          : names.some((name) => content.includes(name))
            ? 72
            : content.includes('description')
              ? 48
              : 24;
        return {
          revision: request.revision,
          logicalSize: { width: request.boxWidth, height },
          firstLine: { blockSize: height, baselineFromTop: height * 0.8 },
        };
      },
    };
    const components = createTestComponentIndex(graph, 'page');
    const projection = new SceneGeometryProjection({
      textLayoutMetrics: provider,
    });
    const local = new LocalScene(graph);
    try {
      const result = projectEditGeometry(
        projection,
        { pageId: 'page', graph, components },
        new Map(),
        [columnId!, root.id],
      );
      expect(result.diagnostics).toEqual([]);
      const owner = local.forOwner('scene-geometry');
      for (const [id, patch] of result.patches) owner.overrideNode(id, patch);
      const effective = effectiveSceneGraph(graph, local);
      const wire = projectWireAutoLayout(
        [...effective.getAllNodes().values()],
        effective,
        { pageId: 'page', components },
        undefined,
        createInstanceTextLayoutProjection(provider),
      );
      expect(wire.converged).toBe(true);
      expect(
        local.getEffectiveNode(columnId!)!.components.transform.height,
      ).toBe(wire.nodes.get(columnId!)!.components.transform.height);
      expect(requests.filter((id) => id === 'label')).toHaveLength(1);
      expect(graph.getNode('label')!.components.transform.height).toBe(58);
      expect(graph.getNode(columnId!)!.components.transform.height).toBe(10);
    } finally {
      graph.destroy();
    }
  });

  it('shares one synchronous text budget between physical and occurrence sizing', () => {
    const { graph, columnId } = cardDesign(60, { inColumn: true });
    const physical = createTestNode('text', {
      transform: { width: 10, height: 10 },
    });
    physical.components.text!.autoResize = 'auto-both';
    setPlainTextOnYFragment(
      physical.components.text!.doc,
      `normal ${'y'.repeat(2800)}`,
    );
    graph.addNode(physical);
    let measuredBytes = 0;
    const provider: TextLayoutMetricsProvider = {
      ...metrics,
      measureText: (request) => {
        measuredBytes += request.document.byteLength;
        return metrics.measureText(request);
      },
    };
    try {
      projectEditGeometry(
        new SceneGeometryProjection({ textLayoutMetrics: provider }),
        {
          pageId: 'page',
          graph,
          components: createTestComponentIndex(graph, 'page'),
        },
        new Map(),
        [columnId!, physical.id],
      );
      expect(measuredBytes).toBeLessThanOrEqual(
        MAX_SYNC_TEXT_MEASUREMENT_BYTES,
      );
    } finally {
      graph.destroy();
    }
  });

  it('reports deferred occurrence sizing to the caller when a scene batch exceeds its text budget', () => {
    const { graph, columnId } = cardDesign(60, { inColumn: true });
    try {
      const result = projectEditGeometry(
        new SceneGeometryProjection({ textLayoutMetrics: metrics }),
        {
          pageId: 'page',
          graph,
          components: createTestComponentIndex(graph, 'page'),
        },
        new Map(),
        [columnId!],
      );
      const deferred = result.diagnostics.flatMap(
        ({ deferredIds }) => deferredIds ?? [],
      );
      expect(deferred.length).toBeGreaterThan(0);
      expect(
        deferred.every((id) => graph.getNode(id)?.components.instance),
      ).toBe(true);
    } finally {
      graph.destroy();
    }
  });

  it('keeps source boxes when bound metrics are unavailable despite an unrelated ambient canvas', () => {
    const { graph, columnId } = cardDesign(2, { inColumn: true });
    setActiveTextLayoutMetricsProvider(metrics);
    try {
      const result = projectEditGeometry(
        new SceneGeometryProjection({ textLayoutMetrics: null }),
        {
          pageId: 'page',
          graph,
          components: createTestComponentIndex(graph, 'page'),
        },
        new Map(),
        [columnId!],
      );
      expect(result.patches.get(columnId!)?.transform).toMatchObject({
        width: 30,
        height: 40,
      });
    } finally {
      graph.destroy();
    }
  });

  it.each(['edit', 'commit'] as const)(
    'reserves the same overridden occurrence height in a hugging physical column during %s projection',
    (kind) => {
      const { graph, columnId, instanceIds } = cardDesign(2, {
        inColumn: true,
        overrideFor: () => 'override\nsecond line',
      });
      const components = createTestComponentIndex(graph, 'page');
      const projection = new SceneGeometryProjection({
        textLayoutMetrics: metrics,
      });
      const source = new Map([
        [
          columnId!,
          {
            transform: {
              ...graph.getNode(columnId!)!.components.transform,
              x: 1,
            },
          },
        ],
      ]);
      try {
        const wire = projectWireAutoLayout(
          [...graph.getAllNodes().values()],
          graph,
          { pageId: 'page', components },
          undefined,
          createInstanceTextLayoutProjection(metrics),
        );
        expect(wire.converged).toBe(true);
        expect(wire.nodes.get(columnId!)!.components.transform.height).toBe(
          100,
        );
        const project = () =>
          kind === 'edit'
            ? projectEditGeometry(
                projection,
                { pageId: 'page', graph, components },
                source,
                [columnId!],
              ).patches
            : projectCommitGeometry(
                projection,
                testCanvasStateProvider(
                  graph,
                  {
                    getGraph: () => graph,
                    getComponentIndex: () => components,
                    getEditingState: () => ({ nodeId: null }),
                  },
                  'page',
                ),
                source,
                new Map(),
              );
        const plan = project();
        expect(project()).toEqual(plan);
        expect(plan?.get(columnId!)?.transform).toMatchObject({
          width: wire.nodes.get(columnId!)!.components.transform.width,
          height: wire.nodes.get(columnId!)!.components.transform.height,
        });
        expect(graph.getNode(columnId!)!.components.transform.height).toBe(10);
        expect(
          instanceIds.map(
            (id) => graph.getNode(id)!.components.transform.height,
          ),
        ).toEqual([20, 20]);
        expect(graph.getNode('label')!.components.transform.height).toBe(10);
      } finally {
        graph.destroy();
      }
    },
  );
});
