import { describe, it, expect } from 'vitest';
import { collectPathEditChrome } from '../../../src/render-core/chrome/collectPathEditChrome';
import {
  mapAffinePoint,
  nodeWorldAffine,
  WorldTransformCache,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode, PathComponent } from '@repo/engine/nodes';
import type { PresenceProvider } from '../../../src/core/PresenceProvider';

function pathComp(
  vertices: {
    x: number;
    y: number;
    handleIn?: { x: number; y: number };
    handleOut?: { x: number; y: number };
  }[],
): PathComponent {
  return {
    fillRule: 'nonzero',
    subPaths: [
      {
        closed: false,
        vertices: vertices.map((v) => ({
          x: v.x,
          y: v.y,
          handleIn: v.handleIn ?? null,
          handleOut: v.handleOut ?? null,
          vertexType: 'straight',
        })),
      },
    ],
  };
}

function makeNode(
  id: string,
  over: Partial<BaseNode['components']['transform']> = {},
  path?: PathComponent,
  parentId: string | null = null,
): BaseNode {
  const components: Record<string, unknown> = {
    transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0, ...over },
    appearance: {
      opacity: 1,
      visible: true,
      locked: false,
      blendMode: 'normal',
    },
  };
  if (path) components.path = path;
  return {
    id,
    type: path ? 'path' : 'rect',
    name: id,
    parentId,
    components,
  } as unknown as BaseNode;
}

function makeGraph(nodes: Record<string, BaseNode>): SceneGraphLike {
  return {
    getNode: (id: string) => nodes[id],
    getParent: (id: string) => {
      const p = nodes[id]?.parentId;
      return p ? nodes[p] : null;
    },
    getChildIds: () => [],
    getRootIds: () => Object.keys(nodes),
    getAllNodes: () => new Map(Object.entries(nodes)),
    getVersion: () => 1,
    getAncestors: () => [],
  } as unknown as SceneGraphLike;
}

const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

const baseInputs = () => ({
  presence: noPresence,
  worldTransformCache: new WorldTransformCache(),
});

describe('collectPathEditChrome', () => {
  it('returns an empty array when nothing is being edited', () => {
    const graph = makeGraph({
      a: makeNode('a', {}, pathComp([{ x: 0, y: 0 }])),
    });
    expect(
      collectPathEditChrome({ ...baseInputs(), editingPathId: null, graph }),
    ).toEqual([]);
  });

  it('returns an empty array when the node has no path component', () => {
    const graph = makeGraph({ a: makeNode('a') });
    expect(
      collectPathEditChrome({ ...baseInputs(), editingPathId: 'a', graph }),
    ).toEqual([]);
  });

  it('emits a flat world-point list with resolved handle endpoints', () => {
    const graph = makeGraph({
      p: makeNode(
        'p',
        { x: 100, y: 200 },
        pathComp([
          {
            x: 10,
            y: 10,
            handleIn: { x: -4, y: 0 },
            handleOut: { x: 4, y: 2 },
          },
          { x: 30, y: 20 },
        ]),
      ),
    });
    const result = collectPathEditChrome({
      ...baseInputs(),
      editingPathId: 'p',
      graph,
    });
    expect(result).toHaveLength(2);
    // First vertex: anchor offset by world origin; handles resolved to absolute.
    expect(result[0]).toEqual({
      ax: 110,
      ay: 210,
      inX: 106,
      inY: 210,
      outX: 114,
      outY: 212,
      hasIn: true,
      hasOut: true,
    });
    // Second vertex: no handles.
    expect(result[1]).toMatchObject({
      ax: 130,
      ay: 220,
      hasIn: false,
      hasOut: false,
    });
  });

  it('includes ANCESTOR offset (the bug fix): a path nested in a frame', () => {
    // Frame at (50,60); path child at local (100,200). Old code used the path's
    // plain transform only — the fix folds in the ancestor offset via the world
    // transform. Vertex (0,0) → world (50+100, 60+200) = (150,260).
    const graph = makeGraph({
      frame: makeNode('frame', { x: 50, y: 60 }),
      p: makeNode('p', { x: 100, y: 200 }, pathComp([{ x: 0, y: 0 }]), 'frame'),
    });
    const result = collectPathEditChrome({
      ...baseInputs(),
      editingPathId: 'p',
      graph,
    });
    expect(result[0]!.ax).toBe(150);
    expect(result[0]!.ay).toBe(260);
  });

  it('applies node ROTATION (the bug fix): vertex rotates about the box center', () => {
    // 90° rotation, box 100×100 at origin → center (50,50); local (0,0) → (100,0).
    const graph = makeGraph({
      p: makeNode(
        'p',
        { x: 0, y: 0, width: 100, height: 100, rotation: 90 },
        pathComp([{ x: 0, y: 0 }]),
      ),
    });
    const result = collectPathEditChrome({
      ...baseInputs(),
      editingPathId: 'p',
      graph,
    });
    expect(result[0]!.ax).toBeCloseTo(100, 5);
    expect(result[0]!.ay).toBeCloseTo(0, 5);
  });

  it('honors a PRESENCE override (the bug fix): a live drag moves the overlay', () => {
    const dragged: PresenceProvider = {
      getLocalPresence: () => ({
        gestureId: 'g',
        kind: 'drag',
        nodeIds: ['p'],
        overrides: new Map([
          [
            'p',
            {
              transform: {
                x: 300,
                y: 400,
                width: 100,
                height: 100,
                rotation: 0,
              },
            },
          ],
        ]),
      }),
      getRemotePresences: () => new Map(),
      setLocalPresence: () => {},
      subscribe: () => () => {},
    } as unknown as PresenceProvider;

    const graph = makeGraph({
      p: makeNode('p', { x: 100, y: 200 }, pathComp([{ x: 5, y: 5 }])),
    });
    const result = collectPathEditChrome({
      ...baseInputs(),
      presence: dragged,
      editingPathId: 'p',
      graph,
    });
    // Overridden world origin (300,400) + local (5,5) = (305,405).
    expect(result[0]!.ax).toBe(305);
    expect(result[0]!.ay).toBe(405);
  });

  it('maps anchors and both handles through nested skew and mirroring', () => {
    const graph = makeGraph({
      frame: makeNode('frame', {
        x: 100,
        y: 60,
        width: 300,
        height: 200,
        rotation: 20,
        skew: 35,
      }),
      p: makeNode(
        'p',
        {
          x: 40,
          y: 30,
          width: 120,
          height: 80,
          rotation: -15,
          skew: -20,
          flipHorizontal: true,
        },
        pathComp([
          {
            x: 18,
            y: 27,
            handleIn: { x: -7, y: 5 },
            handleOut: { x: 11, y: -9 },
          },
        ]),
        'frame',
      ),
    });
    const localToWorld = nodeWorldAffine(graph, 'p');

    const [vertex] = collectPathEditChrome({
      ...baseInputs(),
      editingPathId: 'p',
      graph,
    });

    const anchor = mapAffinePoint(localToWorld, { x: 18, y: 27 });
    const handleIn = mapAffinePoint(localToWorld, { x: 11, y: 32 });
    const handleOut = mapAffinePoint(localToWorld, { x: 29, y: 18 });
    expect(vertex).toMatchObject({
      ax: anchor.x,
      ay: anchor.y,
      inX: handleIn.x,
      inY: handleIn.y,
      outX: handleOut.x,
      outY: handleOut.y,
      hasIn: true,
      hasOut: true,
    });
  });
});
