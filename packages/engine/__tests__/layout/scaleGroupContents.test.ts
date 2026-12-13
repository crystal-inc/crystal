import { describe, it, expect } from 'vitest';
import { createStandaloneSceneGraph } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import type { TransformComponent } from '../../src/nodes/types';
import {
  collectScaledContents,
  scaleGroupContents,
} from '../../src/layout/scaleGroupContents';

function seed() {
  const graph = createStandaloneSceneGraph();
  const add = (
    type: 'frame' | 'group' | 'rect',
    id: string,
    parentId: string | undefined,
    transform: Partial<TransformComponent>,
  ) =>
    graph.addNode(
      {
        ...createNode(type, {
          transform: {
            x: 0,
            y: 0,
            width: 10,
            height: 10,
            rotation: 0,
            ...transform,
          },
        }),
        id,
      },
      parentId,
    );
  add('group', 'g', undefined, { width: 100, height: 100 });
  add('rect', 'a', 'g', { x: 10, y: 20, width: 30, height: 40 });
  add('group', 'inner', 'g', { x: 50, y: 50, width: 50, height: 50 });
  add('rect', 'b', 'inner', { x: 5, y: 5, width: 10, height: 10 });
  add('frame', 'frame', 'g', { x: 0, y: 60, width: 40, height: 40 });
  add('rect', 'inFrame', 'frame', { x: 1, y: 2, width: 3, height: 4 });
  return graph;
}

describe('scaleGroupContents', () => {
  it('collects the group’s layers through nested groups, stopping at a frame’s own layers', () => {
    const contents = collectScaledContents(seed(), 'g');
    expect(contents.map((c) => c.id)).toEqual(['a', 'inner', 'b', 'frame']);
  });

  it('scales each layer’s local box by the group’s ratio', () => {
    const patches = scaleGroupContents(
      collectScaledContents(seed(), 'g'),
      2,
      0.5,
    );
    expect(patches.get('a')).toEqual({ x: 20, y: 10, width: 60, height: 20 });
    expect(patches.get('b')).toEqual({ x: 10, y: 2.5, width: 20, height: 5 });
    expect(patches.get('frame')).toEqual({
      x: 0,
      y: 30,
      width: 80,
      height: 20,
    });
    expect(patches.has('inFrame')).toBe(false);
  });
});
