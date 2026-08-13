import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { invertAffine, nodeWorldAffine } from '@repo/engine/geometry';
import { serializeNodeToSvg } from '@repo/engine/svg-export';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import fixture from '../../../render-core/tests/fixtures/slice_region_geometry.json';

describe('Slice region cross-language geometry fixture', () => {
  it('pins the SVG world-to-crop matrix for nested rotation and skew', () => {
    const graph = createStandaloneSceneGraph();
    const createdParent = createNode('frame', { transform: fixture.parent });
    const createdSlice = createNode('slice', { transform: fixture.slice });
    const parent = {
      ...createdParent,
      id: 'fixture-parent',
      components: {
        ...createdParent.components,
        transform: fixture.parent,
      },
    };
    const slice = {
      ...createdSlice,
      id: 'fixture-slice',
      components: {
        ...createdSlice.components,
        transform: fixture.slice,
      },
    };
    graph.addNode(parent);
    graph.addNode(slice, parent.id);
    const worldToCrop = invertAffine(nodeWorldAffine(graph, slice.id));
    for (const key of ['a', 'b', 'c', 'd', 'tx', 'ty'] as const) {
      expect(worldToCrop[key]).toBeCloseTo(fixture.worldToCrop[key], 10);
    }

    const { svg } = serializeNodeToSvg(graph, slice.id, { precision: 10 });
    const matrix = svg.match(/<g transform="matrix\(([^)]*)\)">/)?.[1];
    const serialized = matrix?.split(' ').map(Number);
    const expected = [
      fixture.worldToCrop.a,
      fixture.worldToCrop.b,
      fixture.worldToCrop.c,
      fixture.worldToCrop.d,
      fixture.worldToCrop.tx,
      fixture.worldToCrop.ty,
    ];
    expect(serialized).toHaveLength(expected.length);
    for (let index = 0; index < expected.length; index += 1) {
      expect(serialized![index]).toBeCloseTo(expected[index]!, 5);
    }
  });
});
