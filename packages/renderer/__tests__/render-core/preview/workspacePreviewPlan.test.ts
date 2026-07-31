import { describe, expect, it } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { getNodeRotatedVisualBounds } from '@repo/engine/geometry';
import { uniformValue } from '@repo/shared';
import type { Effect, Stroke } from '@repo/paint';
import { createWorkspacePreviewPlan } from '@repo/renderer/render-core/preview/workspacePreviewPlan';

const output = { width: 960, height: 600, fillRatio: 0.8, maxScale: 2, background: '#101010' };
const black = { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } };

function stroke(overrides: Partial<Stroke> = {}): Stroke {
  return {
    paint: black,
    weight: uniformValue(1),
    opacity: 1,
    position: 'center',
    visible: true,
    ...overrides,
  };
}

function effect(overrides: Partial<Effect> = {}): Effect {
  return { type: 'dropShadow', visible: true, radius: 0, ...overrides };
}

describe('createWorkspacePreviewPlan', () => {
  it('returns a centered identity viewport with null bounds for a missing or empty page', () => {
    expect(createWorkspacePreviewPlan({ ...output, graph: null })).toEqual({
      viewport: { x: 480, y: 300, scale: 1 },
      contentBounds: null,
      background: '#101010',
    });

    expect(createWorkspacePreviewPlan({ ...output, graph: createStandaloneSceneGraph() })).toEqual({
      viewport: { x: 480, y: 300, scale: 1 },
      contentBounds: null,
      background: '#101010',
    });
  });

  it('excludes a hidden root and its visible descendants', () => {
    const graph = createStandaloneSceneGraph();
    const hiddenRoot = createNode('frame', {
      transform: { x: 1000, y: 1000, width: 100, height: 100, rotation: 0 },
      appearance: { visible: false },
    });
    const hiddenChild = createNode('rect', {
      transform: { x: 10, y: 10, width: 100, height: 100, rotation: 0 },
    });
    const visible = createNode('rect', {
      transform: { x: -40, y: 25, width: 80, height: 20, rotation: 0 },
    });
    graph.addNode(hiddenRoot);
    graph.addNode(hiddenChild, hiddenRoot.id);
    graph.addNode(visible);

    const plan = createWorkspacePreviewPlan({ ...output, graph });

    expect(plan.contentBounds).toEqual(getNodeRotatedVisualBounds(graph, visible.id));
  });

  it('excludes a hidden descendant while retaining its visible ancestors and siblings', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const hidden = createNode('rect', {
      transform: { x: 1000, y: 0, width: 50, height: 50, rotation: 0 },
      appearance: { visible: false },
    });
    const sibling = createNode('rect', {
      transform: { x: 150, y: 0, width: 25, height: 25, rotation: 0 },
    });
    graph.addNode(root);
    graph.addNode(hidden, root.id);
    graph.addNode(sibling, root.id);

    const plan = createWorkspacePreviewPlan({ ...output, graph });

    expect(plan.contentBounds).toEqual({ x: 0, y: 0, width: 175, height: 100 });
  });

  it('unions rotated visual bounds including strokes, effects, and negative coordinates', () => {
    const graph = createStandaloneSceneGraph();
    const decorated = createNode('rect', {
      transform: { x: -100, y: -50, width: 80, height: 40, rotation: 45 },
      strokes: { strokes: [stroke({ position: 'outside', weight: uniformValue(8) })] },
      effects: { effects: [effect({ radius: 10, spread: 4, offset: { x: 6, y: -3 } })] },
    });
    const other = createNode('rect', {
      transform: { x: 200, y: 50, width: 20, height: 10, rotation: 0 },
    });
    graph.addNode(decorated);
    graph.addNode(other);

    const a = getNodeRotatedVisualBounds(graph, decorated.id);
    const b = getNodeRotatedVisualBounds(graph, other.id);
    const plan = createWorkspacePreviewPlan({ ...output, graph });

    expect(plan.contentBounds).toEqual({
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.max(a.x + a.width, b.x + b.width) - Math.min(a.x, b.x),
      height: Math.max(a.y + a.height, b.y + b.height) - Math.min(a.y, b.y),
    });
  });

  it('keeps degenerate lines as content and caps a tiny scene at the requested max scale', () => {
    const graph = createStandaloneSceneGraph();
    const line = createNode('line', {
      transform: { x: -10, y: 20, width: 0, height: 80, rotation: 0 },
    });
    graph.addNode(line);

    const plan = createWorkspacePreviewPlan({ ...output, graph });

    // A zero-width line is degenerate on one axis only, so it must still
    // contribute — including the outset of the stroke every line is created
    // with. Deriving the expectation keeps this pinned to "the line counts",
    // not to today's default stroke weight.
    const bounds = getNodeRotatedVisualBounds(graph, line.id);
    expect(bounds.width).toBeGreaterThan(0);
    expect(plan.contentBounds).toEqual(bounds);

    // One thin line cannot fill the output, so the fit is capped rather than
    // magnified without bound, and the content centre lands at the centre.
    expect(plan.viewport.scale).toBe(output.maxScale);
    expect(
      (bounds.x + bounds.width / 2) * plan.viewport.scale + plan.viewport.x,
    ).toBe(output.width / 2);
    expect(
      (bounds.y + bounds.height / 2) * plan.viewport.scale + plan.viewport.y,
    ).toBe(output.height / 2);
  });
});
