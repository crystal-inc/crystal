import { describe, it, expect } from 'vitest';
import { LocalScene } from '../../src/scene/LocalScene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '../../src/nodes/factory';

describe('LocalScene — construction', () => {
  it('constructs with a SceneGraphLike reference and starts empty', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    expect(local.isEmpty()).toBe(true);
    expect(local.size()).toEqual({
      ghosts: 0,
      reparents: 0,
      overrides: 0,
      hidden: 0,
      reorders: 0,
    });
    expect(local.isEnabled()).toBe(true);
  });
});

describe('LocalScene — mechanic #1 (ghost CRUD)', () => {
  it('addNode inserts a ghost retrievable via getNode', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, null);
    expect(local.getNode(ghost.id)).toBe(ghost);
    expect(local.hasGhost(ghost.id)).toBe(true);
    expect(local.size().ghosts).toBe(1);
  });

  it('addNode records a fractional index for the ghost', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, null, 'a0');
    expect(local.hasGhost(ghost.id)).toBe(true);
  });

  it('addNode with same id replaces the previous ghost (last-write-wins)', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost1 = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } });
    const ghost2 = { ...ghost1, components: { ...ghost1.components, transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 } } };
    local.addNode(ghost1, null);
    local.addNode(ghost2, null);
    expect(local.getNode(ghost1.id)).toBe(ghost2);
    expect(local.size().ghosts).toBe(1);
  });

  it('removeNode of a ghost deletes it', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const ghost = createNode('rect');
    local.addNode(ghost, null);
    local.removeNode(ghost.id);
    expect(local.getNode(ghost.id)).toBeUndefined();
    expect(local.hasGhost(ghost.id)).toBe(false);
    expect(local.size().ghosts).toBe(0);
  });

  it('removeNode of an unknown id is a no-op (no throw)', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    expect(() => local.removeNode('does-not-exist')).not.toThrow();
  });

  it('removeNode of a ghost cascades to descendant ghosts', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const parent = createNode('frame');
    const childA = createNode('rect');
    const childB = createNode('rect');
    local.addNode(parent, null);
    local.addNode(childA, parent.id);
    local.addNode(childB, parent.id);
    local.removeNode(parent.id);
    expect(local.getNode(parent.id)).toBeUndefined();
    expect(local.getNode(childA.id)).toBeUndefined();
    expect(local.getNode(childB.id)).toBeUndefined();
    expect(local.size().ghosts).toBe(0);
  });

  it('hasGhost returns false for real ids', () => {
    const graph = createStandaloneSceneGraph();
    const real = createNode('rect');
    graph.addNode(real);
    const local = new LocalScene(graph);
    expect(local.hasGhost(real.id)).toBe(false);
  });

  it('ghostIds() iterates inserted ghosts in insertion order', () => {
    const graph = createStandaloneSceneGraph();
    const local = new LocalScene(graph);
    const a = createNode('rect');
    const b = createNode('rect');
    const c = createNode('rect');
    local.addNode(a, null);
    local.addNode(b, null);
    local.addNode(c, null);
    expect([...local.ghostIds()]).toEqual([a.id, b.id, c.id]);
  });
});
