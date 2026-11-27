import { geometryTestScene } from './_geometryTestScene';
/**
 * SceneGeometrySystem — a frame whose only changes are a staged landing.
 *
 * Staging keeps a landing's members from the systems until its geometry turn
 * and says so in `DirtyFlags.stagedNodes`. A version change explained that way
 * is not an unknown change: the system must not answer it with a whole-scene
 * projection, which is the long frame staging exists to avoid.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import type { DirtyFlags } from '../../src/types';

function flags(nodes: string[], stagedNodes?: string[]): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set(nodes),
    nodeTouches: new Map(),
    ...(stagedNodes ? { stagedNodes: new Set(stagedNodes) } : {}),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

function setup() {
  const graph = createStandaloneSceneGraph();
  const commitEphemeral = vi.fn((fn: () => void) => fn());
  const system = new SceneGeometrySystem();
  system.init({
    localScene: geometryTestScene(graph),
    state: {
      getGraph: () => graph,
      getEditingState: () => ({ nodeId: null }),
      updateComponent: (id: string, key: never, partial: never) =>
        graph.updateComponent(id, key, partial),
      commitEphemeral,
    },
  } as never);
  system.update();
  system.takeFrameStats();
  // A group that does not hug its child: projecting it writes a patch.
  const group = createNode('group', {
    transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
  });
  graph.addNode(group);
  const child = createNode('rect', {
    transform: { x: 30, y: 40, width: 100, height: 80, rotation: 0 },
  });
  graph.addNode(child, group.id);
  return { graph, system, ids: [group.id, child.id] };
}

describe('SceneGeometrySystem with staged arrivals', () => {
  it('does not project a version change explained by staged nodes', () => {
    const { system, ids } = setup();
    system.update(flags([], ids));
    expect(system.takeFrameStats().passes).toBe(0);
  });

  it('projects the same nodes on their geometry turn', () => {
    const { system, ids } = setup();
    system.update(flags([], ids));
    system.takeFrameStats();
    system.update(flags(ids));
    expect(system.takeFrameStats().patches).toBeGreaterThan(0);
  });

  it('still answers an unexplained version change with a projection', () => {
    const { system } = setup();
    system.update(flags([]));
    expect(system.takeFrameStats().patches).toBeGreaterThan(0);
  });
});
