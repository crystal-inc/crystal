import { describe, expect, it } from 'vitest';
import { combineNodesAsPath, flattenNodes } from '../../src/operations';
import { createNode } from '../../src/nodes/factory';
import { hasComponent } from '../../src/nodes/guards';
import { createStandaloneSceneGraph } from '../../src/testing';
import type { SceneGraph } from '../../src/scene/SceneGraph';

function rect(
  graph: SceneGraph,
  box: { x: number; y: number; width: number; height: number },
  parentId: string | null = null,
): string {
  const node = createNode('rect', { transform: { ...box, rotation: 0 } });
  graph.addNode(node, parentId);
  return node.id;
}

describe('combineNodesAsPath', () => {
  it('unions overlapping rects into one path spanning both', () => {
    const graph = createStandaloneSceneGraph();
    const a = rect(graph, { x: 0, y: 0, width: 100, height: 100 });
    const b = rect(graph, { x: 50, y: 50, width: 100, height: 100 });

    const id = combineNodesAsPath(graph, [a, b], 'union')!;
    const node = graph.getNode(id)!;

    expect(node.type).toBe('path');
    expect(hasComponent(node, 'path')).toBe(true);
    expect(node.components.path!.subPaths.length).toBeGreaterThan(0);
    expect(node.components.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 150,
      height: 150,
    });
  });

  it('consumes the operands — the result is evaluated, not a container', () => {
    const graph = createStandaloneSceneGraph();
    const a = rect(graph, { x: 0, y: 0, width: 100, height: 100 });
    const b = rect(graph, { x: 50, y: 50, width: 100, height: 100 });

    const id = combineNodesAsPath(graph, [a, b], 'union')!;

    expect(graph.getNode(a)).toBeUndefined();
    expect(graph.getNode(b)).toBeUndefined();
    expect(graph.getChildIds(id)).toHaveLength(0);
  });

  it('cuts later operands out of the first, keeping the remainder', () => {
    const graph = createStandaloneSceneGraph();
    // A 100×100 square with its top-left quarter bitten out.
    const base = rect(graph, { x: 0, y: 0, width: 100, height: 100 });
    const bite = rect(graph, { x: 0, y: 0, width: 50, height: 50 });

    const id = combineNodesAsPath(graph, [base, bite], 'subtract')!;
    const node = graph.getNode(id)!;

    expect(node.components.transform).toMatchObject({
      width: 100,
      height: 100,
    });
    expect(node.components.path!.subPaths.length).toBeGreaterThan(0);
  });

  it('reads subtract order from the id list, not the scene', () => {
    const graph = createStandaloneSceneGraph();
    const small = rect(graph, { x: 0, y: 0, width: 50, height: 50 });
    const large = rect(graph, { x: 0, y: 0, width: 100, height: 100 });

    // small − large removes everything; large − small leaves an L.
    expect(combineNodesAsPath(graph, [small, large], 'subtract')).toBeNull();

    const graph2 = createStandaloneSceneGraph();
    const small2 = rect(graph2, { x: 0, y: 0, width: 50, height: 50 });
    const large2 = rect(graph2, { x: 0, y: 0, width: 100, height: 100 });
    expect(
      combineNodesAsPath(graph2, [large2, small2], 'subtract'),
    ).not.toBeNull();
  });

  it('keeps only the overlap when intersecting', () => {
    const graph = createStandaloneSceneGraph();
    const a = rect(graph, { x: 0, y: 0, width: 100, height: 100 });
    const b = rect(graph, { x: 60, y: 60, width: 100, height: 100 });

    const id = combineNodesAsPath(graph, [a, b], 'intersect')!;
    const node = graph.getNode(id)!;

    expect(node.components.transform).toMatchObject({
      x: 60,
      y: 60,
      width: 40,
      height: 40,
    });
  });

  it('combines in WORLD space, so operands under different parents still meet', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 200, y: 0, width: 300, height: 300, rotation: 0 },
    });
    graph.addNode(frame, null);

    // Rect A sits at world (200,0) via its parent; rect B is a root node placed
    // to overlap it. A local-space union would put them 200px apart.
    const inside = rect(
      graph,
      { x: 0, y: 0, width: 100, height: 100 },
      frame.id,
    );
    const outside = rect(graph, { x: 250, y: 0, width: 100, height: 100 });

    const id = combineNodesAsPath(graph, [outside, inside], 'union')!;
    const node = graph.getNode(id)!;

    // Union of world boxes (200..300) and (250..350) is one 150-wide run.
    expect(node.parentId).toBeNull();
    expect(node.components.transform).toMatchObject({ x: 200, width: 150 });
  });

  it('stores the result in its parent’s local space', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createNode('frame', {
      transform: { x: 200, y: 100, width: 300, height: 300, rotation: 0 },
    });
    graph.addNode(frame, null);
    const a = rect(graph, { x: 0, y: 0, width: 100, height: 100 }, frame.id);
    const b = rect(graph, { x: 50, y: 0, width: 100, height: 100 }, frame.id);

    const id = combineNodesAsPath(graph, [a, b], 'union')!;
    const node = graph.getNode(id)!;

    // Parent-local, so the frame's own (200,100) offset is NOT baked in.
    expect(node.parentId).toBe(frame.id);
    expect(node.components.transform).toMatchObject({ x: 0, y: 0, width: 150 });
  });

  it('carries the first operand’s fills', () => {
    const graph = createStandaloneSceneGraph();
    const a = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      fills: {
        fills: [
          {
            paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    graph.addNode(a, null);
    const b = rect(graph, { x: 50, y: 50, width: 100, height: 100 });

    const id = combineNodesAsPath(graph, [a.id, b], 'union')!;
    const fills = graph.getNode(id)!.components.fills!.fills;

    expect(fills).toHaveLength(1);
    expect(fills[0]!.paint).toEqual({
      type: 'solid',
      color: { r: 1, g: 0, b: 0, a: 1 },
    });
  });

  it('refuses input it cannot combine, without mutating the scene', () => {
    const graph = createStandaloneSceneGraph();
    const a = rect(graph, { x: 0, y: 0, width: 100, height: 100 });

    expect(combineNodesAsPath(graph, [], 'union')).toBeNull();
    expect(combineNodesAsPath(graph, [a, 'ghost'], 'union')).toBeNull();
    // Disjoint shapes have no intersection, so there is nothing to commit.
    const far = rect(graph, { x: 900, y: 900, width: 10, height: 10 });
    expect(combineNodesAsPath(graph, [a, far], 'intersect')).toBeNull();

    expect(graph.getNode(a)).toBeDefined();
    expect(graph.getNode(far)).toBeDefined();
  });

  it('refuses a parent that cannot accept the result, leaving the operands intact', () => {
    const graph = createStandaloneSceneGraph();
    const instance = createNode('frame', {
      transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
    });
    // An instance is read-only, so nothing may be inserted under it.
    instance.components.instance = {
      componentSetId: 'set',
      variantId: 'variant',
    };
    graph.addNode(instance, null);
    const a = rect(graph, { x: 0, y: 0, width: 100, height: 100 }, instance.id);
    const b = rect(
      graph,
      { x: 50, y: 50, width: 100, height: 100 },
      instance.id,
    );

    expect(combineNodesAsPath(graph, [a, b], 'union')).toBeNull();
    expect(graph.getNode(a)).toBeDefined();
    expect(graph.getNode(b)).toBeDefined();
  });
});

describe('flattenNodes', () => {
  it('is the union spelling of combineNodesAsPath', () => {
    const graph = createStandaloneSceneGraph();
    const a = rect(graph, { x: 0, y: 0, width: 100, height: 100 });
    const b = rect(graph, { x: 50, y: 50, width: 100, height: 100 });

    const id = flattenNodes(graph, [a, b])!;
    const node = graph.getNode(id)!;

    expect(node.type).toBe('path');
    expect(node.components.transform).toMatchObject({
      width: 150,
      height: 150,
    });
  });
});
