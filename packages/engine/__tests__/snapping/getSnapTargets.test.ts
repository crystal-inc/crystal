import * as transforms from '../../src/geometry/worldTransform';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { SceneGraph } from '../../src/scene';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared';
import {
  getSnapTargets,
  getSnapTargetsForParent,
} from '../../src/snapping/getSnapTargets';
import { getSnapTarget } from '../../src/snapping/getSnapTarget';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `n${++counter}`);
});

function makeGraph(): SceneGraph {
  return createStandaloneSceneGraph();
}

describe('getSnapTargets', () => {
  it('queries one or several selected siblings and treats frame lookup separately from exclusion', () => {
    const graph = makeGraph();
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 400, height: 400, rotation: 0 },
    });
    graph.addNode(frame);
    const child = (x: number) => {
      const node = createNode('rect', {
        transform: { x, y: 10, width: 50, height: 50, rotation: 0 },
      });
      graph.addNode(node, frame.id);
      return node.id;
    };
    const a = child(10);
    const b = child(100);
    try {
      const ids = (anchors: string[], exclude?: string[]) =>
        getSnapTargets(graph, anchors, exclude).map(({ id }) => id);
      expect(ids([a]).sort()).toEqual([b, frame.id].sort());
      expect(ids([a], []).sort()).toEqual([a, b, frame.id].sort());

      const c = child(200);
      expect(ids([a, b]).sort()).toEqual([c, frame.id].sort());
    } finally {
      graph.destroy();
    }
  });

  it('scans one shared sibling collection only once', () => {
    const g = makeGraph();
    const nodes = Array.from({ length: 5 }, (_, index) =>
      createNode('rect', {
        transform: {
          x: index * 100,
          y: 0,
          width: 50,
          height: 50,
          rotation: 0,
        },
      }),
    );
    for (const node of nodes) g.addNode(node);
    const getRootIds = vi.spyOn(g, 'getRootIds');

    getSnapTargets(
      g,
      nodes.slice(0, 4).map((node) => node.id),
    );

    expect(getRootIds).toHaveBeenCalledOnce();
  });

  it('returns empty for unknown node', () => {
    const g = makeGraph();
    const targets = getSnapTargets(g, ['nonexistent']);
    expect(targets).toEqual([]);
  });

  it('keeps root anchors, default exclusions and explicit exclusions independent', () => {
    const graph = makeGraph();
    const root = (x: number) => {
      const node = createNode('rect', {
        transform: { x, y: 0, width: 50, height: 50, rotation: 0 },
      });
      graph.addNode(node);
      return node.id;
    };
    const a = root(0);
    const b = root(100);
    try {
      expect(
        getSnapTargets(graph, [a], [])
          .map(({ id }) => id)
          .sort(),
      ).toEqual([a, b].sort());
      const defaults = getSnapTargets(graph, [a]);
      expect(defaults).toEqual(getSnapTargets(graph, [a], [a]));
      expect(defaults.map(({ id }) => id)).toEqual([b]);

      const c = root(200);
      expect(
        getSnapTargets(graph, [a], [b])
          .map(({ id }) => id)
          .sort(),
      ).toEqual([a, c].sort());
      expect(
        getSnapTargets(graph, [a])
          .map(({ id }) => id)
          .sort(),
      ).toEqual([b, c].sort());
    } finally {
      graph.destroy();
    }
  });
});

describe('hidden layers', () => {
  it('offers no target for a layer hidden itself or by any ancestor', () => {
    const graph = makeGraph();
    const add = (
      type: 'frame' | 'group' | 'rect',
      parentId?: string,
      visible = true,
    ) => {
      const node = createNode(type, {
        transform: { x: 10, y: 10, width: 50, height: 50, rotation: 0 },
      });
      node.components.appearance.visible = visible;
      graph.addNode(node, parentId);
      return node.id;
    };
    const page = add('frame');
    const anchor = add('rect', page);
    const shown = add('rect', page);
    const hidden = add('rect', page, false);
    const hiddenGroup = add('group', page, false);
    add('rect', hiddenGroup);
    const hiddenFrame = add('frame', undefined, false);
    const inHiddenFrame = add('rect', hiddenFrame);
    const deep = add('rect', add('group', hiddenFrame));

    expect(
      getSnapTargets(graph, [anchor])
        .map(({ id }) => id)
        .sort(),
    ).toEqual([page, shown].sort());
    expect(getSnapTarget(graph, hidden)).toBeNull();
    // Hidden through its parent, and through a grandparent.
    expect(getSnapTarget(graph, inHiddenFrame)).toBeNull();
    expect(getSnapTarget(graph, deep)).toBeNull();
    // Placing inside a hidden frame snaps to neither it nor its children.
    expect(getSnapTargetsForParent(graph, hiddenFrame)).toEqual([]);
  });
});

describe('getSnapTargetsForParent', () => {
  it('offers an empty parent for corner alignment until its rotation makes it an object target', () => {
    const graph = makeGraph();
    const parent = createNode('frame', {
      transform: { x: 100, y: 100, width: 400, height: 300, rotation: 0 },
    });
    graph.addNode(parent);
    expect(getSnapTargetsForParent(graph, parent.id)).toEqual([
      {
        kind: 'frame',
        id: parent.id,
        bounds: { x: 100, y: 100, width: 400, height: 300 },
      },
    ]);
    graph.updateComponent(parent.id, 'transform', { rotation: 30 });
    expect(getSnapTargetsForParent(graph, parent.id)).toEqual([
      expect.objectContaining({ kind: 'object', id: parent.id }),
    ]);
    graph.destroy();
  });

  it('measures a turned layer by the box it is drawn in', () => {
    const graph = makeGraph();
    const parent = createNode('frame', {
      transform: { x: 0, y: 0, width: 1000, height: 1000, rotation: 0 },
    });
    graph.addNode(parent);
    const turned = createNode('rect', {
      transform: { x: 10, y: 10, width: 100, height: 100, rotation: 45 },
    });
    graph.addNode(turned, parent.id);
    const half = 50 * Math.SQRT2;
    const target = getSnapTargetsForParent(graph, parent.id).find(
      ({ id }) => id === turned.id,
    )!;
    expect(target.bounds.x).toBeCloseTo(60 - half, 9);
    expect(target.bounds.y).toBeCloseTo(60 - half, 9);
    expect(target.bounds.width).toBeCloseTo(2 * half, 9);
    expect(target.bounds.height).toBeCloseTo(2 * half, 9);
    graph.destroy();
  });
});

it('does not decompose the same world matrix again for ordinary snap targets', () => {
  const graph = makeGraph();
  const frame = createNode('frame', {
    transform: { x: 50, y: 12, width: 300, height: 180, rotation: 16 },
  });
  graph.addNode(frame);
  const ids = Array.from({ length: 100 }, (_, i) => {
    const child = createNode('rect', {
      transform: { x: i * 3, y: i * 7, width: 50, height: 15, rotation: 20 },
    });
    graph.addNode(child, frame.id);
    return child.id;
  });
  const calls = vi.spyOn(transforms, 'getWorldTransform');
  try {
    const targets = getSnapTargetsForParent(graph, frame.id);
    expect(targets.map((t) => t.id)).toEqual([...ids, frame.id]);
    expect(targets.every((t) => t.kind === 'object')).toBe(true);
    expect(calls.mock.calls.map(([, id]) => id)).toEqual([frame.id]);
  } finally {
    calls.mockRestore();
    graph.destroy();
  }
});
