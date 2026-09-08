/**
 * The cleanup contract of the text-auto-box-metrics spec, asserted as
 * BEHAVIOUR at the interfaces rather than by grepping for deleted names.
 *
 * Each test below states one thing the intrinsic-geometry path must be true of
 * now that the duplicate authorities are gone. They are deliberately blind to
 * how the path is implemented — none of them names a helper — so a future
 * refactor that keeps the properties keeps the tests.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStandaloneSceneGraph, createTestNode } from '@repo/engine/testing';
import { DEFAULT_LAYOUT_CONFIG, type LayoutConfig } from '@repo/engine/layout';
import { SceneGeometryProjection } from '../../src/systems/SceneGeometryProjection';
import {
  graphGeometryRead,
  writeGeometryPlan,
} from '../../src/systems/sceneGeometry/readPlan';
import { setActiveTextLayoutMetricsProvider } from '../../src/text-metrics';
import type {
  TextLayoutMetrics,
  TextLayoutMetricsProvider,
  TextLayoutMetricsRequest,
} from '../../src/text-metrics/types';
import { setActiveTextLayoutSource } from '../../src/render-core/readback/activeTextLayoutSource';
import { applyTextCase } from '../../src/shapes/text/measure';

afterEach(() => {
  setActiveTextLayoutMetricsProvider(null);
  setActiveTextLayoutSource(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A provider that answers with fixed numbers and records what it was asked. */
function recordingProvider(
  metrics: Omit<TextLayoutMetrics, 'revision'>,
): TextLayoutMetricsProvider & { readonly requests: TextLayoutMetricsRequest[] } {
  const requests: TextLayoutMetricsRequest[] = [];
  return {
    requests,
    internFont: () => 1,
    measureText: (request) => {
      requests.push(request);
      return { ...metrics, revision: request.revision };
    },
  };
}

function textGraph(
  autoResize: 'fixed' | 'auto-height' | 'auto-width' | 'auto-both',
  transform: { width: number; height: number },
) {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('text', {
    transform: { x: 0, y: 0, ...transform, rotation: 0 },
  });
  graph.addNode(node);
  graph.updateComponent(node.id, 'text', { autoResize });
  return { graph, id: node.id };
}

describe('intrinsic text geometry — one authority', () => {
  it('sizes an auto-both node from the provider and from nothing else', () => {
    const { graph, id } = textGraph('auto-both', { width: 10, height: 10 });
    const provider = recordingProvider({
      logicalSize: { width: 129.25, height: 121.5 },
      firstLine: { blockSize: 121.5, baselineFromTop: 97.25 },
      inkBounds: null,
    });
    setActiveTextLayoutMetricsProvider(provider);

    writeGeometryPlan(
      graph,
      new SceneGeometryProjection().project(graphGeometryRead(graph)).patches,
    );

    // The measured box, quantized upward exactly once so it can never be
    // narrower than its own glyphs.
    expect(graph.getNode(id)?.components.transform).toMatchObject({
      width: 130,
      height: 122,
    });
    expect(provider.requests.length).toBeGreaterThan(0);
  });

  it('writes NO box when there is no authority — never an estimated one', () => {
    const { graph, id } = textGraph('auto-both', { width: 7, height: 3 });

    // Deliberately hostile: a layout-snapshot read-back IS installed, and the
    // in-thread pipeline would happily produce a number. Neither may be used.
    setActiveTextLayoutSource({
      getLayoutSnapshot: () => ({
        lines: [],
        truncated: false,
        writingMode: 'horizontal-tb',
        inlineSize: 999,
        blockSize: 999,
      }),
    });

    const result = new SceneGeometryProjection().project(
      graphGeometryRead(graph),
    );

    expect(result.patches.has(id)).toBe(false);
    expect(graph.getNode(id)?.components.transform).toMatchObject({
      width: 7,
      height: 3,
    });
  });

  it('honors an explicit null authority instead of borrowing the ambient provider', () => {
    const { graph, id } = textGraph('auto-both', { width: 7, height: 3 });
    const ambient = recordingProvider({
      logicalSize: { width: 129.25, height: 121.5 },
      firstLine: { blockSize: 121.5, baselineFromTop: 97.25 },
      inkBounds: null,
    });
    setActiveTextLayoutMetricsProvider(ambient);

    const result = new SceneGeometryProjection({
      textLayoutMetrics: null,
    }).project(graphGeometryRead(graph));

    expect(result.patches.has(id)).toBe(false);
    expect(ambient.requests).toEqual([]);
  });

  it('reaches no ambient text-measurement facility while sizing', () => {
    const { graph } = textGraph('auto-both', { width: 10, height: 10 });
    setActiveTextLayoutMetricsProvider(
      recordingProvider({
        logicalSize: { width: 40, height: 20 },
        firstLine: { blockSize: 20, baselineFromTop: 16 },
        inkBounds: null,
      }),
    );

    const forbidden = vi.fn(() => {
      throw new Error('ambient text measurement reached');
    });
    vi.stubGlobal('OffscreenCanvas', class {
      getContext = forbidden;
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      forbidden as never,
    );

    expect(() =>
      new SceneGeometryProjection().project(graphGeometryRead(graph)),
    ).not.toThrow();
    expect(forbidden).not.toHaveBeenCalled();
  });

  it('re-measures rather than reusing a stale answer when the payload changes', () => {
    const { graph, id } = textGraph('auto-both', { width: 10, height: 10 });
    const provider = recordingProvider({
      logicalSize: { width: 40, height: 20 },
      firstLine: { blockSize: 20, baselineFromTop: 16 },
      inkBounds: null,
    });
    setActiveTextLayoutMetricsProvider(provider);

    const projection = new SceneGeometryProjection();
    projection.project(graphGeometryRead(graph));
    const afterFirst = provider.requests.length;

    // An unchanged payload must not be re-measured…
    projection.project(graphGeometryRead(graph));
    expect(provider.requests.length).toBe(afterFirst);

    // …and a changed one must be, with a NEW revision, so nothing can answer
    // about the previous state.
    graph.updateComponent(id, 'text', { autoResize: 'auto-height' });
    projection.project(graphGeometryRead(graph));
    expect(provider.requests.length).toBeGreaterThan(afterFirst);
    expect(provider.requests.at(-1)!.revision).toBe(
      provider.requests[0]!.revision + 1,
    );
  });

  it('refuses a measurement that answers about another revision', () => {
    const { graph } = textGraph('auto-both', { width: 10, height: 10 });
    setActiveTextLayoutMetricsProvider({
      internFont: () => 1,
      measureText: (request) => ({
        revision: request.revision + 1,
        logicalSize: { width: 40, height: 20 },
        firstLine: null,
        inkBounds: null,
      }),
    });

    expect(() =>
      new SceneGeometryProjection().project(graphGeometryRead(graph)),
    ).toThrow(/revision/);
  });
});

describe('small caps are a font feature, not a measured transform', () => {
  it('leaves the string alone, the way render-core does', () => {
    // Uppercasing here measured a string the painter never draws — every
    // lowercase letter measured at cap height instead of at small-cap height.
    expect(applyTextCase('Small Caps', 'small-caps')).toBe('Small Caps');
    expect(applyTextCase('Small Caps', 'upper')).toBe('SMALL CAPS');
  });
});

describe('auto-layout baseline alignment', () => {
  const BASELINE_LAYOUT: LayoutConfig = {
    ...DEFAULT_LAYOUT_CONFIG,
    mode: 'horizontal',
    crossAxisAlign: 'baseline',
    widthSizing: 'fixed',
    heightSizing: 'fixed',
  };

  it("uses the canonical first line's own baseline, not a fraction of the line box", () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 200, rotation: 0 },
    });
    graph.addNode(frame);
    graph.updateComponent(frame.id, 'children', { layout: BASELINE_LAYOUT });

    const text = createTestNode('text', {
      transform: { x: 0, y: 0, width: 60, height: 40, rotation: 0 },
    });
    graph.addNode(text, frame.id);
    graph.updateComponent(text.id, 'text', { autoResize: 'fixed' });
    const rect = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 60, height: 90, rotation: 0 },
    });
    graph.addNode(rect, frame.id);

    // A baseline at 0.9 of the line box — a ratio no approximation would
    // produce, so the assertion below can only pass if the real number flowed.
    setActiveTextLayoutMetricsProvider(
      recordingProvider({
        logicalSize: { width: 60, height: 40 },
        firstLine: { blockSize: 40, baselineFromTop: 36 },
        inkBounds: null,
      }),
    );

    writeGeometryPlan(
      graph,
      new SceneGeometryProjection().project(graphGeometryRead(graph)).patches,
    );

    // maxBaseline = max(text 36, rect 90) = 90 → text y = 90 - 36.
    expect(graph.getNode(text.id)?.components.transform.y).toBe(54);
    expect(graph.getNode(rect.id)?.components.transform.y).toBe(0);
  });

  it("adds the vertical-align slack a fixed box distributes above its content", () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    });
    graph.addNode(frame);
    graph.updateComponent(frame.id, 'children', { layout: BASELINE_LAYOUT });

    // A fixed 100-tall box holding 40 of content, bottom-aligned: the first
    // line starts 60 down, so its baseline sits at 60 + 36.
    const text = createTestNode('text', {
      transform: { x: 0, y: 0, width: 60, height: 100, rotation: 0 },
    });
    graph.addNode(text, frame.id);
    graph.updateComponent(text.id, 'text', {
      autoResize: 'fixed',
      verticalAlign: 'bottom',
    });
    const rect = createTestNode('rect', {
      transform: { x: 0, y: 0, width: 60, height: 150, rotation: 0 },
    });
    graph.addNode(rect, frame.id);

    setActiveTextLayoutMetricsProvider(
      recordingProvider({
        logicalSize: { width: 60, height: 40 },
        firstLine: { blockSize: 40, baselineFromTop: 36 },
        inkBounds: null,
      }),
    );

    writeGeometryPlan(
      graph,
      new SceneGeometryProjection().project(graphGeometryRead(graph)).patches,
    );

    // maxBaseline = max(text 96, rect 150) = 150 → text y = 150 - 96.
    expect(graph.getNode(text.id)?.components.transform.y).toBe(54);
  });
});
