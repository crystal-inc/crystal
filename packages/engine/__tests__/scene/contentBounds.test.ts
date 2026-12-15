import { describe, expect, it } from 'vitest';
import { uniformValue } from '@repo/shared';
import type { BuiltinEffect, Stroke } from '@repo/paint';
import { createNode } from '../../src/nodes';
import { getNodeRotatedVisualBounds } from '../../src/geometry';
import {
  getFramingBounds,
  getVisibleContentBounds,
  type SceneGraphLike,
} from '../../src/scene';
import { createStandaloneSceneGraph } from '../../src/testing';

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

function effect(overrides: Partial<BuiltinEffect> = {}): BuiltinEffect {
  return { type: 'dropShadow', visible: true, radius: 0, ...overrides };
}

describe('getVisibleContentBounds', () => {
  it('clips descendant paint bounds through a transformed ancestor chain', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 100, y: 100, width: 100, height: 100, rotation: 45 },
      children: { clipContent: true },
    });
    const child = createNode('rect', {
      transform: { x: 80, y: 80, width: 100, height: 100, rotation: 20 },
      effects: { effects: [effect({ radius: 20 })] },
    });
    graph.addNode(frame);
    graph.addNode(child, frame.id);

    const clipBounds = getNodeRotatedVisualBounds(graph, frame.id);
    expect(getVisibleContentBounds(graph)).toEqual(clipBounds);

    graph.updateComponent(frame.id, 'children', { clipContent: false });
    const unclipped = getVisibleContentBounds(graph)!;
    expect(unclipped.width).toBeGreaterThan(clipBounds.width);
    expect(unclipped.height).toBeGreaterThan(clipBounds.height);
  });

  it('fits a clipping frame without reading descendants that cannot enlarge its bounds', () => {
    const graph = createStandaloneSceneGraph();
    const depth = 200;
    let parentId = null;
    for (let index = 0; index < depth; index++) {
      const frame = createNode('frame', { children: { clipContent: true } });
      graph.addNode(frame, parentId);
      parentId = frame.id;
    }
    const rootId = graph.getRootIds()[0]!;

    let reads = 0;
    const countedGraph = Object.assign(Object.create(graph) as SceneGraphLike, {
      getNode(id: string) {
        reads++;
        return graph.getNode(id);
      },
      getParent(id: string) {
        reads++;
        return graph.getParent(id);
      },
      getChildIds(id: string | null) {
        reads++;
        return graph.getChildIds(id);
      },
    });

    expect(getVisibleContentBounds(countedGraph)).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
    expect(reads).toBeLessThanOrEqual(4);
    reads = 0;
    expect(getFramingBounds(countedGraph, [rootId])).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
    expect(reads).toBeLessThanOrEqual(4);
  });

  it('reports no content for an empty page', () => {
    expect(getVisibleContentBounds(createStandaloneSceneGraph())).toBeNull();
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

    expect(getVisibleContentBounds(graph)).toEqual(
      getNodeRotatedVisualBounds(graph, visible.id),
    );
  });

  it('excludes a hidden descendant while retaining its visible ancestors and siblings', () => {
    const graph = createStandaloneSceneGraph();
    const root = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      children: { clipContent: false },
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

    expect(getVisibleContentBounds(graph)).toEqual({
      x: 0,
      y: 0,
      width: 175,
      height: 100,
    });
  });

  it('unions rotated visual bounds including strokes, effects, and negative coordinates', () => {
    const graph = createStandaloneSceneGraph();
    const decorated = createNode('rect', {
      transform: { x: -100, y: -50, width: 80, height: 40, rotation: 45 },
      strokes: {
        strokes: [stroke({ position: 'outside', weight: uniformValue(8) })],
      },
      effects: {
        effects: [effect({ radius: 10, spread: 4, offset: { x: 6, y: -3 } })],
      },
    });
    const other = createNode('rect', {
      transform: { x: 200, y: 50, width: 20, height: 10, rotation: 0 },
    });
    graph.addNode(decorated);
    graph.addNode(other);

    const a = getNodeRotatedVisualBounds(graph, decorated.id);
    const b = getNodeRotatedVisualBounds(graph, other.id);

    expect(getVisibleContentBounds(graph)).toEqual({
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.max(a.x + a.width, b.x + b.width) - Math.min(a.x, b.x),
      height: Math.max(a.y + a.height, b.y + b.height) - Math.min(a.y, b.y),
    });
  });

  it('keeps a line that is degenerate on one axis', () => {
    const graph = createStandaloneSceneGraph();
    const line = createNode('line', {
      transform: { x: -10, y: 20, width: 0, height: 80, rotation: 0 },
    });
    graph.addNode(line);

    const bounds = getNodeRotatedVisualBounds(graph, line.id);
    expect(bounds.width).toBeGreaterThan(0);
    expect(getVisibleContentBounds(graph)).toEqual(bounds);
  });
});

describe('getFramingBounds', () => {
  function rect(x: number, y: number, extra: object = {}) {
    return createNode('rect', {
      transform: { x, y, width: 100, height: 20, rotation: 0 },
      ...extra,
    });
  }

  it('reuses parent matrices across a deeply nested selection', () => {
    const graph = createStandaloneSceneGraph();
    const ids: string[] = [];
    for (let i = 0; i < 60; i++) {
      const frame = createNode('frame', {
        transform: { x: 1 },
        children: { clipContent: true },
      });
      graph.addNode(frame, ids.at(-1) ?? null);
      ids.push(frame.id);
    }

    let reads = 0;
    let parentReads = 0;
    const countedGraph = Object.assign(Object.create(graph) as SceneGraphLike, {
      getNode(id: string) {
        reads++;
        const node = graph.getNode(id);
        return (
          node && {
            ...node,
            get parentId() {
              parentReads++;
              return node.parentId;
            },
          }
        );
      },
      getParent(id: string) {
        reads++;
        return graph.getParent(id);
      },
      getChildIds(id: string | null) {
        reads++;
        return graph.getChildIds(id);
      },
    });

    expect(getFramingBounds(countedGraph, ids)).toEqual({
      x: 1,
      y: 0,
      width: 159,
      height: 100,
    });
    expect(reads).toBeLessThanOrEqual(8 * ids.length);
    expect(parentReads).toBeLessThanOrEqual(3 * ids.length);
  });

  it('restarts clipping for a selected descendant while keeping the clips below it', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('frame', {
      children: { clipContent: true },
    });
    const selected = createNode('frame', {
      transform: { x: 110, width: 20, height: 20 },
      children: { clipContent: false },
    });
    const innerClip = createNode('frame', {
      transform: { x: 90, width: 100, height: 80 },
      children: { clipContent: true },
    });
    graph.addNode(outer);
    graph.addNode(selected, outer.id);
    graph.addNode(innerClip, selected.id);
    graph.addNode(rect(80, 70), innerClip.id);
    graph.addNode(rect(140, -40), innerClip.id);

    expect(getFramingBounds(graph, [outer.id, selected.id, outer.id])).toEqual({
      x: 0,
      y: 0,
      width: 300,
      height: 100,
    });
  });

  it('frames named nodes beyond a hidden path and only shows children of visible roots', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('frame');
    const hidden = createNode('frame', {
      transform: { x: -180, y: -50, width: 15, height: 20 },
      appearance: { visible: false },
    });
    const visible = createNode('frame', {
      transform: { x: 200, width: 10, height: 10 },
      children: { clipContent: false },
    });
    graph.addNode(outer);
    graph.addNode(hidden, outer.id);
    graph.addNode(visible, hidden.id);
    graph.addNode(rect(180, 0), visible.id);
    graph.addNode(rect(0, -900), hidden.id);

    expect(
      getFramingBounds(graph, [visible.id, 'missing', hidden.id, outer.id]),
    ).toEqual({ x: -180, y: -50, width: 480, height: 150 });
  });

  it('includes an inert component set box only when it is named', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('frame', { children: { clipContent: false } });
    const variant = createNode('frame', { transform: { x: 500, width: 120 } });
    const set = createNode('frame', {
      transform: { x: -400, width: 300 },
      children: { clipContent: false },
      componentSet: { defaultVariantId: variant.id, variantAxes: [] },
    });
    graph.addNode(outer);
    graph.addNode(set, outer.id);
    graph.addNode(variant, set.id);

    expect(getFramingBounds(graph, [outer.id])).toEqual({
      x: 0,
      y: 0,
      width: 220,
      height: 100,
    });
    expect(getFramingBounds(graph, [set.id, outer.id])).toEqual({
      x: -400,
      y: 0,
      width: 620,
      height: 100,
    });
  });

  it('uses the parent chain for clipping when read-only child edges disagree', () => {
    const graph = createStandaloneSceneGraph();
    const clip = createNode('frame', {
      transform: { width: 50 },
      children: { clipContent: true },
    });
    const outer = createNode('frame', { children: { clipContent: false } });
    const selected = createNode('frame', {
      transform: { x: 10, width: 30 },
      children: { clipContent: false },
    });
    const child = rect(130, 0);
    graph.addNode(clip);
    graph.addNode(outer, clip.id);
    graph.addNode(selected, outer.id);
    graph.addNode(child, outer.id);

    const projectedGraph = Object.assign(
      Object.create(graph) as SceneGraphLike,
      {
        getChildIds(id: string | null) {
          if (id === outer.id) return [selected.id];
          if (id === selected.id) return [child.id];
          return graph.getChildIds(id);
        },
      },
    );
    expect(getFramingBounds(projectedGraph, [outer.id, selected.id])).toEqual({
      x: 0,
      y: 0,
      width: 230,
      height: 100,
    });
  });

  it('frames a named hidden layer beside a visible one, where fitting the page skips it', () => {
    const graph = createStandaloneSceneGraph();
    const shown = rect(0, 0);
    const hidden = rect(5000, 5000, { appearance: { visible: false } });
    graph.addNode(shown);
    graph.addNode(hidden);
    expect(getFramingBounds(graph, [shown.id, hidden.id])).toEqual({
      x: 0,
      y: 0,
      width: 5100,
      height: 5020,
    });
    expect(getVisibleContentBounds(graph)).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 20,
    });
  });

  it('frames a layer in full past an ancestor that clips it, but keeps its own clip', () => {
    const graph = createStandaloneSceneGraph();
    const window = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      children: { clipContent: true },
    });
    graph.addNode(window);
    const card = createNode('frame', {
      transform: { x: 50, y: 0, width: 200, height: 100, rotation: 0 },
      children: { clipContent: true },
    });
    graph.addNode(card, window.id);
    graph.addNode(rect(150, 0), card.id); // pokes 100 past the card's right edge
    expect(getFramingBounds(graph, [card.id])).toEqual({
      x: 50,
      y: 0,
      width: 200,
      height: 100,
    });
  });

  it('frames what a layer paints outside its unclipped box', () => {
    const graph = createStandaloneSceneGraph();
    const group = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      children: { clipContent: false },
    });
    graph.addNode(group);
    graph.addNode(rect(300, 0), group.id);
    expect(getFramingBounds(graph, [group.id])).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 100,
    });
  });

  it('includes the corners of a rotated node', () => {
    const graph = createStandaloneSceneGraph();
    const banner = createNode('rect', {
      transform: { x: 0, y: 0, width: 200, height: 20, rotation: 45 },
    });
    graph.addNode(banner);
    const bounds = getFramingBounds(graph, [banner.id])!;
    expect(bounds).toEqual(getNodeRotatedVisualBounds(graph, banner.id));
    expect(bounds.height).toBeGreaterThan(100);
  });

  it('includes stroke and shadow reach', () => {
    const graph = createStandaloneSceneGraph();
    const card = rect(0, 0, {
      strokes: {
        strokes: [stroke({ weight: uniformValue(4), position: 'outside' })],
      },
      effects: { effects: [effect({ radius: 40 })] },
    });
    graph.addNode(card);
    expect(getFramingBounds(graph, [card.id])).toEqual({
      x: -44,
      y: -44,
      width: 188,
      height: 108,
    });
  });

  it('frames a hidden target where it sits when nothing requested paints', () => {
    const graph = createStandaloneSceneGraph();
    const hidden = rect(300, 300, { appearance: { visible: false } });
    graph.addNode(hidden);
    expect(getFramingBounds(graph, [hidden.id])).toEqual({
      x: 300,
      y: 300,
      width: 100,
      height: 20,
    });
  });
});
