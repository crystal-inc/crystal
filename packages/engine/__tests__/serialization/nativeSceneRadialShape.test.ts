import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode as createNode,
} from '../../src/testing';
import {
  decodeNativeSceneSnapshot,
  encodeNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '../../src/serialization';

describe('native scene snapshot — radial shapes', () => {
  it('encodes polygon and star roots with distinct radial fields and hydrates them after a JSON round trip', () => {
    const graph = createStandaloneSceneGraph();
    const polygon = createNode('polygon', {
      transform: { x: 0, y: 0, width: 50, height: 50 },
    });
    const star = createNode('star', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
    });
    const movedStar = createNode('star', {
      transform: { x: 10, y: 20, width: 80, height: 80 },
    });
    graph.addNode(polygon);
    graph.addNode(star);
    graph.addNode(movedStar);
    graph.updateComponent(polygon.id, 'radialShape', { pointCount: 6 });
    graph.updateComponent(star.id, 'radialShape', {
      pointCount: 5,
      innerRatio: 0.4,
    });
    graph.updateComponent(movedStar.id, 'radialShape', {
      pointCount: 7,
      innerRatio: 0.35,
    });

    const snapshot = encodeNativeSceneSnapshot(graph, [
      polygon.id,
      star.id,
      movedStar.id,
    ]);
    const parsed = parseNativeSceneSnapshot(
      JSON.parse(JSON.stringify(snapshot)),
    );
    const decoded = decodeNativeSceneSnapshot(parsed);
    const cases = [
      [polygon.id, 'polygon', { pointCount: 6 }],
      [star.id, 'star', { pointCount: 5, innerRatio: 0.4 }],
      [movedStar.id, 'star', { pointCount: 7, innerRatio: 0.35 }],
    ] as const;
    for (const [id, type, shape] of cases) {
      for (const current of [
        snapshot.nodes.find((entry) => entry.id === id),
        decoded.getNode(id),
      ]) {
        expect(current?.type).toBe(type);
        expect(current?.components.radialShape).toEqual(shape);
      }
    }
  });

  it('rejects an unknown field, point count or inner ratio on separate native inputs', () => {
    const graph = createStandaloneSceneGraph();
    const polygon = createNode('polygon', {
      transform: { x: 0, y: 0, width: 50, height: 50 },
    });
    const star = createNode('star', {
      transform: { x: 0, y: 0, width: 50, height: 50 },
    });
    graph.addNode(polygon);
    graph.addNode(star);
    graph.updateComponent(star.id, 'radialShape', { pointCount: 5 });
    const bases = {
      star: JSON.stringify(encodeNativeSceneSnapshot(graph, [star.id])),
      polygon: JSON.stringify(encodeNativeSceneSnapshot(graph, [polygon.id])),
    };
    for (const [type, field, value, message] of [
      ['star', 'bogus', 1, /unknown field "bogus"/],
      ['polygon', 'pointCount', 2, /radialShape\.pointCount/],
      ['star', 'innerRatio', 1.5, /radialShape\.innerRatio/],
    ] as const) {
      const copy = JSON.parse(bases[type]);
      copy.nodes[0].components.radialShape[field] = value;
      expect(() => parseNativeSceneSnapshot(copy), field).toThrow(message);
    }
  });
});
