import { describe, it, expect } from 'vitest';
import { LocalScene } from '../../src/scene/LocalScene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';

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
