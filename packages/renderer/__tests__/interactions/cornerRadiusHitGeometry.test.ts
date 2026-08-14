import { cornersFromTuple, perCornerValue, uniformValue } from '@repo/shared';
import { describe, it, expect } from 'vitest';
import {
  mapAffinePoint,
  transformAffine,
  WorldTransformCache,
} from '@repo/engine/geometry';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { BaseNode } from '@repo/engine/nodes';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import { buildCornerRadiusHitHandles } from '../../src/interactions/helpers/selectionHitGeometry';
import { hitTestCornerHandles } from '../../src/interactions/helpers/chromeHitTest';
import { collectCornerHandlesChrome } from '../../src/render-core/chrome/collectCornerHandlesChrome';

function makeRect(
  id: string,
  over: Partial<BaseNode['components']['transform']> = {},
  cornerRadius: number | [number, number, number, number] = 0,
): BaseNode {
  return {
    id,
    type: 'rect' as never,
    name: id,
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0, ...over },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      cornerRadius: {
        cornerRadius: typeof cornerRadius === 'number'
          ? uniformValue(cornerRadius)
          : perCornerValue(cornersFromTuple(cornerRadius)),
      },
    },
  } as unknown as BaseNode;
}

/** A node WITHOUT a cornerRadius component (e.g. an ellipse). */
function makeEllipse(id: string): BaseNode {
  return {
    id,
    type: 'ellipse' as never,
    name: id,
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  } as unknown as BaseNode;
}

function makeGraph(nodes: Record<string, BaseNode>): SceneGraphLike {
  const getParent = (id: string): BaseNode | null => {
    const parentId = nodes[id]?.parentId;
    return parentId ? (nodes[parentId] ?? null) : null;
  };
  return {
    getNode: (id: string) => nodes[id],
    getParent,
    getChildIds: () => [],
    getRootIds: () => Object.keys(nodes),
    getAllNodes: () => new Map(Object.entries(nodes)),
    getVersion: () => 1,
    getAncestors: (id: string) => {
      const ancestors: BaseNode[] = [];
      let parent = getParent(id);
      while (parent) {
        ancestors.push(parent);
        parent = getParent(parent.id);
      }
      return ancestors;
    },
  } as unknown as SceneGraphLike;
}

const noPresence: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

const vp = { x: 0, y: 0, scale: 1 };

function inputs(graph: SceneGraphLike, selectedIds: Set<string>) {
  return {
    selectedIds,
    graph,
    presence: noPresence,
    worldTransformCache: new WorldTransformCache(),
    viewport: vp,
  };
}

describe('buildCornerRadiusHitHandles (render-agnostic corner handles)', () => {
  it('emits 4 projected corner handles for a single rect', () => {
    const graph = makeGraph({ a: makeRect('a') });
    const handles = buildCornerRadiusHitHandles(inputs(graph, new Set(['a'])));
    expect(handles).toHaveLength(4);
    expect(handles.map((h) => h.cornerIndex).sort()).toEqual([0, 1, 2, 3]);
  });

  it('produces handles a click can hit (round-trips through hitTestCornerHandles)', () => {
    const graph = makeGraph({ a: makeRect('a') });
    const handles = buildCornerRadiusHitHandles(inputs(graph, new Set(['a'])));
    // Each handle's own screen center must hit its own corner index.
    for (const handle of handles) {
      const hit = hitTestCornerHandles(handle.screenX, handle.screenY, handles);
      expect(hit).not.toBeNull();
      expect(hit!.cornerIndex).toBe(handle.cornerIndex);
    }
  });

  it('returns no handles for a node without a cornerRadius component', () => {
    const graph = makeGraph({ a: makeEllipse('a') });
    expect(buildCornerRadiusHitHandles(inputs(graph, new Set(['a'])))).toHaveLength(0);
  });

  it('returns no handles when the node is too small on screen', () => {
    // 10x10 world at scale 1 is below CORNER_RADIUS_MIN_SIZE (40px).
    const graph = makeGraph({ a: makeRect('a', { width: 10, height: 10 }) });
    expect(buildCornerRadiusHitHandles(inputs(graph, new Set(['a'])))).toHaveLength(0);
  });

  it('returns no handles for a multi-selection (corner radius is single-node only)', () => {
    const graph = makeGraph({ a: makeRect('a'), b: makeRect('b', { x: 300 }) });
    expect(buildCornerRadiusHitHandles(inputs(graph, new Set(['a', 'b'])))).toHaveLength(0);
  });

  it('places mirrored nested-skew hit targets on the asymmetric handles Rust draws', () => {
    const parent = makeRect('parent', {
      x: 100,
      y: 60,
      width: 300,
      height: 200,
      rotation: 25,
      skew: 50,
      flipHorizontal: true,
    });
    const child = {
      ...makeRect(
        'child',
        {
          x: 40,
          y: 30,
          width: 140,
          height: 90,
          rotation: -35,
          skew: -30,
        },
        [4, 24, 32, 40],
      ),
      parentId: parent.id,
    };
    const graph = makeGraph({ parent, child });
    const selectedIds = new Set([child.id]);
    const worldTransformCache = new WorldTransformCache();
    const wire = collectCornerHandlesChrome({
      selectedIds,
      transformActive: false,
      scale: 1,
      graph,
      presence: noPresence,
      worldTransformCache,
    })!;
    const hits = buildCornerRadiusHitHandles({
      selectedIds,
      graph,
      presence: noPresence,
      worldTransformCache,
      viewport: vp,
    });

    const drawnBoxToWorld = transformAffine({
      x: wire.x,
      y: wire.y,
      width: wire.w,
      height: wire.h,
      rotation: (wire.rotation * 180) / Math.PI,
      skew: (wire.skew * 180) / Math.PI,
    });
    const maxRadius = Math.min(wire.w, wire.h) / 2;
    const offsets = wire.radii.map((radius) =>
      Math.max(Math.min(radius, maxRadius), 16),
    );
    const expected = [
      { x: offsets[0]!, y: offsets[0]! },
      { x: wire.w - offsets[1]!, y: offsets[1]! },
      { x: wire.w - offsets[2]!, y: wire.h - offsets[2]! },
      { x: offsets[3]!, y: wire.h - offsets[3]! },
    ].map((point) => mapAffinePoint(drawnBoxToWorld, point));

    expect(hits).toHaveLength(4);
    for (const [index, hit] of hits.entries()) {
      expect(hit.screenX, `corner ${index} x`).toBeCloseTo(expected[index]!.x, 9);
      expect(hit.screenY, `corner ${index} y`).toBeCloseTo(expected[index]!.y, 9);
    }
  });
});
