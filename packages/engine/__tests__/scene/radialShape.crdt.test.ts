import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { rebuildShadow } from '../../src/scene/shadow';
import { SceneSchemaError } from '../../src/scene/errors';
import { createNode } from '../../src/nodes/factory';
import { cloneNode } from '../../src/nodes/clone';
import { hasComponent } from '../../src/nodes/guards';
import {
  RADIAL_SHAPE_POINT_COUNT,
  RADIAL_SHAPE_INNER_RATIO,
  SYS_ID,
  SYS_TYPE,
} from '../../src/scene/keys';
import type { BaseNode } from '@repo/engine/nodes';

const ORIGIN = Symbol('radial-test-origin');

function freshGraph() {
  const ydoc = new Y.Doc();
  const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(ydoc, yNodes, ORIGIN);
  return { ydoc, yNodes, graph };
}

describe('radialShape — CRDT round-trip', () => {
  it('polygon round-trips pointCount with no innerRatio', () => {
    const { graph } = freshGraph();
    const node = createNode('polygon', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 7 } });
    graph.addNode(node);
    const read = graph.getNode(node.id)!;
    expect(hasComponent(read, 'radialShape')).toBe(true);
    if (hasComponent(read, 'radialShape')) {
      expect(read.components.radialShape.pointCount).toBe(7);
      expect(read.components.radialShape.innerRatio).toBeUndefined();
    }
  });

  it('star round-trips pointCount + innerRatio', () => {
    const { graph } = freshGraph();
    const node = createNode('star', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 6, innerRatio: 0.4 } });
    graph.addNode(node);
    const read = graph.getNode(node.id)!;
    if (hasComponent(read, 'radialShape')) {
      expect(read.components.radialShape.pointCount).toBe(6);
      expect(read.components.radialShape.innerRatio).toBe(0.4);
    }
  });

  it('persists an exact-zero innerRatio (persisted model allows 0)', () => {
    const { graph } = freshGraph();
    const node = createNode('star', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 5, innerRatio: 0 } });
    graph.addNode(node);
    const read = graph.getNode(node.id)!;
    if (hasComponent(read, 'radialShape')) {
      expect(read.components.radialShape.innerRatio).toBe(0);
    }
  });

  it('updateComponent changes pointCount and toggles polygon↔star via innerRatio', () => {
    const { graph } = freshGraph();
    const node = createNode('polygon', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 3 } });
    graph.addNode(node);

    graph.updateComponent(node.id, 'radialShape', { pointCount: 8 });
    let read = graph.getNode(node.id)!;
    if (hasComponent(read, 'radialShape')) expect(read.components.radialShape.pointCount).toBe(8);

    // polygon → star
    graph.updateComponent(node.id, 'radialShape', { innerRatio: 0.5 });
    read = graph.getNode(node.id)!;
    if (hasComponent(read, 'radialShape')) expect(read.components.radialShape.innerRatio).toBe(0.5);

    // star → polygon (clear the inner ratio)
    graph.updateComponent(node.id, 'radialShape', { innerRatio: undefined });
    read = graph.getNode(node.id)!;
    if (hasComponent(read, 'radialShape')) expect(read.components.radialShape.innerRatio).toBeUndefined();
  });
});

describe('radialShape — clone', () => {
  it('deep-clones the radialShape bag independently', () => {
    const star = createNode('star', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 5, innerRatio: 0.3 } });
    const clone = cloneNode(star, 'variant');
    expect(clone.components.radialShape).toEqual({ pointCount: 5, innerRatio: 0.3 });
    expect(clone.components.radialShape).not.toBe(star.components.radialShape);
  });

  it('deep-clones a polygon (no innerRatio) independently', () => {
    const poly = createNode('polygon', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 6 } });
    const clone = cloneNode(poly, 'variant');
    expect(clone.components.radialShape).toEqual({ pointCount: 6 });
    expect(clone.components.radialShape).not.toBe(poly.components.radialShape);
  });
});

describe('radialShape — typed corrupt-decode failure (never clamps)', () => {
  it('rebuildShadow throws SceneSchemaError for an out-of-range persisted pointCount', () => {
    const ydoc = new Y.Doc();
    const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
    const yNode = new Y.Map<unknown>();
    yNodes.set('a', yNode);
    yNode.set(SYS_ID, 'a');
    yNode.set(SYS_TYPE, 'polygon');
    yNode.set(RADIAL_SHAPE_POINT_COUNT, 2); // below the [3, 60] floor
    expect(() => rebuildShadow(yNode)).toThrow(SceneSchemaError);
  });

  it('rebuildShadow throws SceneSchemaError for an out-of-range persisted innerRatio', () => {
    const ydoc = new Y.Doc();
    const yNodes = ydoc.getMap<Y.Map<unknown>>('nodes');
    const yNode = new Y.Map<unknown>();
    yNodes.set('a', yNode);
    yNode.set(SYS_ID, 'a');
    yNode.set(SYS_TYPE, 'star');
    yNode.set(RADIAL_SHAPE_POINT_COUNT, 5);
    yNode.set(RADIAL_SHAPE_INNER_RATIO, 1.5); // above [0, 1]
    expect(() => rebuildShadow(yNode)).toThrow(SceneSchemaError);
  });

  it('addNode rejects a corrupt radialShape before mutating Yjs state', () => {
    const { ydoc, yNodes, graph } = freshGraph();
    const before = Y.encodeStateVector(ydoc);
    const seed = createNode('polygon', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    const bad = {
      ...seed,
      components: { ...seed.components, radialShape: { pointCount: 100 } },
    } as unknown as BaseNode;

    expect(() => graph.addNode(bad)).toThrow(SceneSchemaError);
    expect(yNodes.has(bad.id)).toBe(false);
    expect(Y.encodeStateVector(ydoc)).toEqual(before);
  });

  it('updateComponent fails closed on an out-of-range pointCount', () => {
    const { graph } = freshGraph();
    const node = createNode('polygon', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 5 } });
    graph.addNode(node);
    expect(() => graph.updateComponent(node.id, 'radialShape', { pointCount: 1 })).toThrow(
      SceneSchemaError,
    );
    const read = graph.getNode(node.id)!;
    if (hasComponent(read, 'radialShape')) expect(read.components.radialShape.pointCount).toBe(5);
  });
});

describe('radialShape — undo', () => {
  it('undo restores the previous pointCount', () => {
    const { yNodes, graph } = freshGraph();
    const undo = new Y.UndoManager(yNodes, { trackedOrigins: new Set([ORIGIN]) });
    const node = createNode('polygon', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 }, radialShape: { pointCount: 3 } });
    graph.addNode(node);
    undo.stopCapturing();

    graph.updateComponent(node.id, 'radialShape', { pointCount: 9 });
    let read = graph.getNode(node.id)!;
    if (hasComponent(read, 'radialShape')) expect(read.components.radialShape.pointCount).toBe(9);

    undo.undo();
    read = graph.getNode(node.id)!;
    if (hasComponent(read, 'radialShape')) expect(read.components.radialShape.pointCount).toBe(3);
  });
});

describe('radialShape — variable bindings on radial params + corner radius / smoothing', () => {
  it('carries + round-trips + clones valueSources bindings targeting radial params, cornerRadius, and cornerSmoothing', () => {
    const { graph } = freshGraph();
    const node = createNode('star', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      radialShape: { pointCount: 5, innerRatio: 0.382 },
      valueSources: {
        sources: {
          'radialShape:pointCount': { source: '{shape.points}' },
          'radialShape:innerRatio': { source: '{shape.ratio}' },
          'cornerRadius:all': { source: '{radius.md}' },
          cornerSmoothing: { source: '{smooth.default}' },
        },
      },
    });
    graph.addNode(node);

    const read = graph.getNode(node.id)!;
    expect(hasComponent(read, 'valueSources')).toBe(true);
    if (hasComponent(read, 'valueSources')) {
      const s = read.components.valueSources.sources;
      expect(s['radialShape:pointCount']?.source).toBe('{shape.points}');
      expect(s['radialShape:innerRatio']?.source).toBe('{shape.ratio}');
      expect(s['cornerRadius:all']?.source).toBe('{radius.md}');
      expect(s['cornerSmoothing']?.source).toBe('{smooth.default}');
    }

    const clone = cloneNode(read, 'variant');
    expect(clone.components.valueSources).toEqual(read.components.valueSources);
    expect(clone.components.valueSources).not.toBe(read.components.valueSources);
  });
});
