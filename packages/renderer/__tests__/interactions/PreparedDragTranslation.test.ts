import { expect, it, vi } from 'vitest';
import {
  createNode,
  normalizeTransformForWrite,
  type NodeType,
} from '@repo/engine/nodes';
import { getWorldTransform, type Affine2D } from '@repo/engine/geometry';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { parentPlacement } from '../../src/interactions/helpers/parentPlacement';
import { flexFlowParent } from '../../src/systems/sceneGeometry/flexFlow';
import { PreparedDragTranslation } from '../../src/interactions/gestures/NodeDragInteraction/PreparedDragTranslation';

it('uses the same placement rules for every draggable node type under root, plain and affine parents', () => {
  const types = [
    'rect',
    'ellipse',
    'path',
    'polygon',
    'star',
    'line',
    'arrow',
    'frame',
    'text',
    'image',
  ] satisfies NodeType[];
  const graph = createStandaloneSceneGraph();
  const affine: Affine2D = {
    a: 0.8,
    b: 0.3,
    c: -0.2,
    d: 1.1,
    tx: 123.75,
    ty: -46.2,
  };
  graph.addNode({
    ...createNode('frame', { transform: { x: 50, y: -20 } }),
    id: 'plain',
  });
  graph.addNode({
    ...createNode('frame', {
      children: { clipContent: false, flexLayout: DEFAULT_FLEX_LAYOUT },
    }),
    id: 'flex',
  });
  const idsByType = new Map<NodeType, string[]>();
  for (const type of types) {
    const ids: string[] = [];
    for (const parentId of [null, 'plain', 'flex'])
      for (const absolute of [false, true]) {
        const node = createNode(type, {
          transform: { x: 11.3, y: -4.4, width: 20, height: 10 },
          ...(absolute
            ? {
                layoutChild: {
                  ...DEFAULT_FLEX_ITEM_LAYOUT,
                  participation: 'absolute',
                },
              }
            : {}),
        });
        node.id = `${type}:${parentId}-${absolute}`;
        graph.addNode(node, parentId, undefined, {
          preserveFractionalPosition: true,
        });
        ids.push(node.id);
      }
    idsByType.set(type, ids);
  }
  const read = vi.spyOn(graph, 'getNode');
  try {
    for (const [type, ids] of idsByType) {
      const starts = new Map(
        ids.map((id) => [id, getWorldTransform(graph, id)]),
      );
      const primary = ids[0]!;
      const start = starts.get(primary)!;
      const others = new Map(starts);
      others.delete(primary);
      read.mockClear();
      const prepared = PreparedDragTranslation.prepare({
        graph,
        sourceGraph: graph,
        sourceVersion: graph.getVersion(),
        primaryId: primary,
        primaryStart: start,
        otherStarts: others,
        carriedIds: new Set(ids),
        autoLayoutAffine: () => affine,
      })!;
      const before = graph.getAllNodes();
      for (const delta of [
        { x: 0.137, y: -0.211 },
        { x: 30, y: -40 },
        { x: -20.501, y: 15.499 },
      ]) {
        read.mockClear();
        const frame = prepared.project({
          x: start.x + delta.x,
          y: start.y + delta.y,
        });
        expect(read).not.toHaveBeenCalled();
        const overrides = new Map<string, unknown>();
        let minX = Infinity,
          minY = Infinity,
          maxX = -Infinity,
          maxY = -Infinity;
        const dx = start.x + delta.x - start.x,
          dy = start.y + delta.y - start.y;
        for (const id of ids) {
          const node = graph.getNode(id)!;
          const point = starts.get(id)!;
          let target =
            id === primary
              ? { x: start.x + delta.x, y: start.y + delta.y }
              : { x: point.x + dx, y: point.y + dy };
          // What the commit writes: whole pixels unless a flow places it.
          if (flexFlowParent(graph, id) === null) {
            if (node.parentId === null)
              target = normalizeTransformForWrite(type, target);
            else {
              const placement = parentPlacement(
                graph,
                node.parentId,
                () => affine,
              );
              target = placement.toWorld(
                normalizeTransformForWrite(
                  type,
                  placement.toLocal(target, node.components.transform),
                ),
                node.components.transform,
              );
            }
          }
          overrides.set(id, {
            transform: { ...node.components.transform, ...target },
          });
          minX = Math.min(
            minX,
            target.x,
            target.x + node.components.transform.width,
          );
          minY = Math.min(
            minY,
            target.y,
            target.y + node.components.transform.height,
          );
          maxX = Math.max(
            maxX,
            target.x,
            target.x + node.components.transform.width,
          );
          maxY = Math.max(
            maxY,
            target.y,
            target.y + node.components.transform.height,
          );
        }
        expect(frame.presence.overrides).toEqual(overrides);
        expect(frame.bounds).toEqual({
          x: minX,
          y: minY,
          width: maxX - minX,
          height: maxY - minY,
        });
      }
      expect(graph.getAllNodes()).toBe(before);
      prepared.dispose();
    }
  } finally {
    read.mockRestore();
    graph.destroy();
  }
});

it('owns stable membership and keeps earlier snapshots unchanged after later moves and source cleanup', () => {
  const graph = createStandaloneSceneGraph();
  const node = createNode('rect');
  node.id = 'r';
  graph.addNode(node);
  const carried = new Set(['r', 'child']);
  const others = new Map();
  const compiled = PreparedDragTranslation.prepare({
    graph,
    sourceGraph: graph,
    sourceVersion: graph.getVersion(),
    primaryId: 'r',
    primaryStart: { x: 0, y: 0 },
    otherStarts: others,
    carriedIds: carried,
    autoLayoutAffine: () => {
      throw new Error('unexpected affine');
    },
  })!;
  const first = compiled.project({ x: 10, y: 20 });
  const second = compiled.project({ x: 30, y: 40 });
  carried.clear();
  others.clear();
  graph.destroy();
  expect(first.presence.overrides.get('r')!.transform!.x).toBe(10);
  expect(second.presence.overrides.get('r')!.transform!.x).toBe(30);
  expect(first.presence.rigidTranslation!.nodeIds).toEqual(
    new Set(['r', 'child']),
  );
  expect(second.presence.nodeIds).toBe(first.presence.nodeIds);
});
