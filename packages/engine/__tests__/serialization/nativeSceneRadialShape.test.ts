import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes';
import { createStandaloneSceneGraph } from '../../src/testing';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '../../src/serialization';

describe('native scene snapshot — radial shapes', () => {
  it('encodes a polygon node', () => {
    const graph = createStandaloneSceneGraph();
    const polygon = createNode('polygon', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
    });
    graph.addNode(polygon, null);

    const snapshot = encodeNativeSceneSnapshot(graph, [polygon.id]);
    const node = snapshot.nodes.find((n) => n.id === polygon.id);
    expect(node?.type).toBe('polygon');
  });

  it('encodes a star node and preserves its radialShape component', () => {
    const graph = createStandaloneSceneGraph();
    const star = createNode('star', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
    });
    graph.addNode(star, null);
    graph.updateComponent(star.id, 'radialShape', {
      pointCount: 5,
      innerRatio: 0.4,
    });

    const snapshot = encodeNativeSceneSnapshot(graph, [star.id]);
    const node = snapshot.nodes.find((n) => n.id === star.id);
    expect(node?.type).toBe('star');
    expect(node?.components.radialShape).toEqual({
      pointCount: 5,
      innerRatio: 0.4,
    });
  });

  it('round-trips a star through encode → parse → decode', () => {
    const graph = createStandaloneSceneGraph();
    const star = createNode('star', {
      transform: { x: 10, y: 20, width: 80, height: 80 },
    });
    graph.addNode(star, null);
    graph.updateComponent(star.id, 'radialShape', {
      pointCount: 7,
      innerRatio: 0.35,
    });

    const snapshot = encodeNativeSceneSnapshot(graph, [star.id]);
    const parsed = parseNativeSceneSnapshot(JSON.parse(JSON.stringify(snapshot)));
    const decoded = decodeNativeSceneSnapshot(parsed);

    const node = decoded.getNode(star.id);
    expect(node?.type).toBe('star');
    expect(node?.components.radialShape).toEqual({
      pointCount: 7,
      innerRatio: 0.35,
    });
  });

  it('encodes a polygon whose radialShape omits innerRatio', () => {
    const graph = createStandaloneSceneGraph();
    const polygon = createNode('polygon', {
      transform: { x: 0, y: 0, width: 50, height: 50 },
    });
    graph.addNode(polygon, null);
    graph.updateComponent(polygon.id, 'radialShape', { pointCount: 6 });

    const snapshot = encodeNativeSceneSnapshot(graph, [polygon.id]);
    const node = snapshot.nodes.find((n) => n.id === polygon.id);
    expect(node?.components.radialShape).toEqual({ pointCount: 6 });
  });

  it('rejects an unknown field inside radialShape', () => {
    const graph = createStandaloneSceneGraph();
    const star = createNode('star', {
      transform: { x: 0, y: 0, width: 50, height: 50 },
    });
    graph.addNode(star, null);
    graph.updateComponent(star.id, 'radialShape', { pointCount: 5 });

    const snapshot = encodeNativeSceneSnapshot(graph, [star.id]);
    const tampered = JSON.parse(JSON.stringify(snapshot));
    const target = tampered.nodes.find((n: { id: string }) => n.id === star.id);
    target.components.radialShape.bogus = 1;

    expect(() => parseNativeSceneSnapshot(tampered)).toThrow(
      /unknown field "bogus"/,
    );
  });

  it('rejects a point count outside the persisted range', () => {
    const graph = createStandaloneSceneGraph();
    const polygon = createNode('polygon', {
      transform: { x: 0, y: 0, width: 50, height: 50 },
    });
    graph.addNode(polygon, null);

    const snapshot = encodeNativeSceneSnapshot(graph, [polygon.id]);
    const tampered = JSON.parse(JSON.stringify(snapshot));
    const target = tampered.nodes.find(
      (n: { id: string }) => n.id === polygon.id,
    );
    target.components.radialShape.pointCount = 2;

    expect(() => parseNativeSceneSnapshot(tampered)).toThrow(
      /radialShape\.pointCount/,
    );
  });

  it('rejects an inner ratio outside [0, 1]', () => {
    const graph = createStandaloneSceneGraph();
    const star = createNode('star', {
      transform: { x: 0, y: 0, width: 50, height: 50 },
    });
    graph.addNode(star, null);

    const snapshot = encodeNativeSceneSnapshot(graph, [star.id]);
    const tampered = JSON.parse(JSON.stringify(snapshot));
    const target = tampered.nodes.find((n: { id: string }) => n.id === star.id);
    target.components.radialShape.innerRatio = 1.5;

    expect(() => parseNativeSceneSnapshot(tampered)).toThrow(
      /radialShape\.innerRatio/,
    );
  });
});
