/**
 * SceneGeometrySystem: geometry a frame carries over from the last one.
 *
 * What a page settles privately stays in an overlay. A frame that only owes
 * some nodes their geometry, such as the reveal of a landing, starts from that
 * overlay for those nodes. Rebuilding the whole overlay first would make the
 * reveal of a small section cost more the more of the page is settled.
 */
import { describe, expect, it, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import type { DirtyFlags } from '../../src/types';
import { geometryTestScene } from './_geometryTestScene';

function dirty(...ids: string[]): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set(ids),
    nodeTouches: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

/** Boards of one group each, stored at a box that does not fit its content. */
function page(boards: number) {
  const graph = createStandaloneSceneGraph();
  const add = (node: BaseNode, id: string, parentId: string | null) => {
    node.id = id;
    graph.addNode(node, parentId);
  };
  for (let i = 0; i < boards; i += 1) {
    add(
      createNode('frame', {
        transform: { x: i * 700, y: 0, width: 600, height: 600 },
      }),
      `board-${i}`,
      null,
    );
    add(
      createNode('group', {
        transform: { x: 0, y: 0, width: 500, height: 500 },
      }),
      `group-${i}`,
      `board-${i}`,
    );
    add(
      createNode('rect', {
        transform: { x: 30, y: 40, width: 100, height: 80 },
      }),
      `rect-${i}`,
      `group-${i}`,
    );
  }
  const scene = geometryTestScene(graph);
  const system = new SceneGeometrySystem();
  system.init({
    localScene: scene,
    state: {
      getGraph: () => graph,
      getEditingState: () => ({ nodeId: null }),
      updateComponent: (id: string, key: never, partial: never) =>
        graph.updateComponent(id, key, partial),
      commitEphemeral: (write: () => void) => write(),
    },
  } as never);
  return {
    graph,
    system,
    boxes: () =>
      [...graph.getAllNodes().keys()].map((id) => [
        id,
        scene.getEffectiveNode(id)?.components.transform,
      ]),
    close() {
      system.destroy();
      graph.destroy();
    },
  };
}

describe('SceneGeometrySystem over geometry it already settled', () => {
  it('reads only the board it settles again', () => {
    const { graph, system, boxes, close } = page(6);
    try {
      system.update();
      const settled = boxes();
      expect(settled).toContainEqual([
        'group-5',
        expect.objectContaining({ width: 100, height: 80 }),
      ]);
      const read = vi.spyOn(graph, 'getNode');
      system.update(dirty('rect-0'));
      const ids = new Set(read.mock.calls.map(([id]) => id));
      read.mockRestore();
      expect(ids).toContain('group-0');
      expect([...ids].filter((id) => !id.endsWith('-0'))).toEqual([]);
      expect(boxes()).toEqual(settled);
    } finally {
      close();
    }
  });
});
