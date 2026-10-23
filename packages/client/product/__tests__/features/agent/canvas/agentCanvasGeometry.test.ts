import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph, createTestNode, createTestComponentIndex } from '@repo/engine/testing';
import { effectiveSceneGraph } from '@repo/renderer';
import { instanceEffectiveHitBox } from '@repo/renderer/selection';
import { projectAgentCanvasGeometry } from '@/features/agent/canvas/agentCanvasGeometry';

const camera = { x: 0, y: 0, scale: 1 };

describe('projectAgentCanvasGeometry', () => {
  it('preserves rotated ancestor corners through zoom and pan', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 100, y: 200, width: 100, height: 100, rotation: 90 },
      }),
      id: 'parent',
    });
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 10, y: 20, width: 30, height: 10 },
      }),
      id: 'child',
    }, 'parent');

    expect(projectAgentCanvasGeometry(graph, ['child'], { x: 7, y: -3, scale: 2 }))
      .toEqual([{
        nodeId: 'child',
        points: [{ x: 367, y: 417 }, { x: 367, y: 477 }, { x: 347, y: 477 }, { x: 347, y: 417 }],
        left: 347,
        top: 417,
        width: 20,
        height: 60,
      }]);
  });

  it('retains an ancestor skew as a parallelogram', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('frame', {
        transform: { width: 100, height: 100, skew: 30 },
      }),
      id: 'parent',
    });
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 50, y: 50, width: 20, height: 10 },
      }),
      id: 'child',
    }, 'parent');

    const [geometry] = projectAgentCanvasGeometry(graph, ['child'], camera);
    expect(geometry?.points[0]).toEqual({ x: 50, y: 50 });
    expect(geometry?.points[1]).toEqual({ x: 70, y: 50 });
    expect(geometry?.points[2]?.x).toBeCloseTo(75);
    expect(geometry?.points[2]?.y).toBeCloseTo(58.660254);
    expect(geometry?.points[3]?.x).toBeCloseTo(55);
    expect(geometry?.points[3]?.y).toBeCloseTo(58.660254);
    expect(geometry?.width).toBeCloseTo(25);
    expect(geometry?.height).toBeCloseTo(8.660254);
  });

  it('filters hidden ancestors, missing targets and invalid or empty boxes', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('frame'), id: 'parent' });
    for (const id of ['child', 'empty', 'invalid', 'transparent']) {
      graph.addNode({ ...createNode('rect'), id }, 'parent');
    }
    const overlay = new LocalScene(graph);
    const owner = overlay.forOwner(Symbol('geometry'));
    owner.overrideNode('empty', { transform: { width: 0, height: 0 } });
    owner.overrideNode('invalid', { transform: { x: Number.NaN } });
    owner.overrideNode('transparent', { appearance: { opacity: 0 } });
    expect(projectAgentCanvasGeometry(effectiveSceneGraph(graph, overlay), ['missing', 'empty', 'invalid', 'transparent'], camera))
      .toEqual([]);
    owner.overrideNode('parent', { appearance: { visible: false } });
    expect(projectAgentCanvasGeometry(effectiveSceneGraph(graph, overlay), ['child'], camera)).toEqual([]);
  });

  it('deduplicates requested targets while keeping their order', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('rect'), id: 'a' });
    graph.addNode({ ...createNode('rect'), id: 'b' });
    expect(projectAgentCanvasGeometry(graph, ['b', 'a', 'b'], camera).map(({ nodeId }) => nodeId))
      .toEqual(['b', 'a']);
  });

  it('keeps only the outer target when a frame and its descendants are requested', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('frame'), id: 'parent' });
    graph.addNode({ ...createNode('rect'), id: 'child' }, 'parent');
    graph.addNode({ ...createNode('rect'), id: 'sibling' });
    expect(projectAgentCanvasGeometry(graph, ['child', 'parent', 'sibling'], camera).map(({ nodeId }) => nodeId))
      .toEqual(['parent', 'sibling']);
  });

  it('preserves separate siblings when their parent is not requested', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createNode('frame'), id: 'parent' });
    graph.addNode({ ...createNode('rect'), id: 'child' }, 'parent');
    graph.addNode({ ...createNode('rect'), id: 'sibling' }, 'parent');
    expect(projectAgentCanvasGeometry(graph, ['child', 'sibling'], camera).map(({ nodeId }) => nodeId))
      .toEqual(['child', 'sibling']);
  });

  it('keeps polygons crossing the visible rect even when all corners are outside', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', { transform: { x: -20, y: -20, width: 140, height: 140 } }),
      id: 'cover',
    });
    graph.addNode({
      ...createNode('rect', { transform: { x: 150, y: 150 } }),
      id: 'offscreen',
    });
    expect(projectAgentCanvasGeometry(graph, ['cover', 'offscreen'], camera, { x: 0, y: 0, width: 100, height: 100 })
      .map(({ nodeId }) => nodeId)).toEqual(['cover']);
  });

  it('culls a rotated polygon whose AABB overlaps the visible rect', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({
      ...createNode('rect', {
        transform: { x: 60, y: 60, width: 100, height: 100, rotation: 45 },
      }),
      id: 'diamond',
    });
    expect(projectAgentCanvasGeometry(graph, ['diamond'], camera, { x: 0, y: 0, width: 50, height: 50 }))
      .toEqual([]);
    expect(projectAgentCanvasGeometry(graph, ['diamond'], camera, { x: 40, y: 100, width: 20, height: 20 }))
      .toHaveLength(1);
  });
});


it('keeps zero-height lines visible at a constant two screen-pixel thickness', () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createNode('line', { transform: { x: 10, y: 20, width: 100, height: 0 } }), id: 'line' });
  expect(projectAgentCanvasGeometry(graph, ['line'], camera)[0]).toMatchObject({ width: 100, height: 2, left: 10, top: 19 });
  expect(projectAgentCanvasGeometry(graph, ['line'], { x: 5, y: 7, scale: 3 })[0]).toMatchObject({ width: 300, height: 2, left: 35, top: 66 });
  graph.destroy();
});

it('draws an ellipse with cubic hit-contour segments instead of a rectangular rim', () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createNode('ellipse', { transform: { x: 10, y: 20, width: 100, height: 80 } }), id: 'ellipse' });
  const [geometry] = projectAgentCanvasGeometry(graph, ['ellipse'], camera);
  expect(geometry?.path).toContain('C');
  expect(geometry?.path).toMatch(/Z$/);
  expect(geometry).toMatchObject({ width: 100, height: 80, left: 10, top: 20 });
  graph.destroy();
});


it('uses the renderer effective instance size when the component differs from its referencing frame', () => {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('frame', { componentSet: { defaultVariantId: 'variant', variantAxes: [] } }), id: 'set' });
  graph.addNode({ ...createTestNode('frame', { componentVariant: { coordinates: {} }, transform: { width: 240, height: 120 } }), id: 'variant' }, 'set');
  graph.addNode({ ...createTestNode('frame', { instance: { componentSetId: 'set', variantId: 'variant' }, instanceOverrides: { properties: [] }, transform: { x: 400, width: 100, height: 60 } }), id: 'instance' });
  const components = createTestComponentIndex(graph, 'page');
  const effective = instanceEffectiveHitBox({ graph, components, pageId: 'page' });
  expect(projectAgentCanvasGeometry(graph, ['instance'], camera, undefined, effective)[0]).toMatchObject({ nodeId: 'instance', left: 400, width: 240, height: 120 });
  graph.destroy();
});
