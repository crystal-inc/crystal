import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  PLACE_RIGHT_GAP,
  placeRightOfContent,
} from '@/features/editor/core/operations/placement/placeRightOfContent';

describe('placeRightOfContent', () => {
  it('starts at the origin on an empty page', () => {
    expect(placeRightOfContent(createStandaloneSceneGraph())).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('centres content of a known size on the origin of an empty page', () => {
    expect(
      placeRightOfContent(createStandaloneSceneGraph(), {
        width: 1440,
        height: 3600,
      }),
    ).toEqual({ x: -720, y: -1800 });
  });

  it('lands right of the rightmost root, aligned with the topmost root', () => {
    const g = createStandaloneSceneGraph();
    g.addNode(
      createNode('rect', {
        transform: { x: 10, y: 50, width: 100, height: 20 },
      }),
    );
    g.addNode(
      createNode('frame', {
        transform: { x: 300, y: -20, width: 200, height: 80 },
      }),
    );
    expect(placeRightOfContent(g)).toEqual({
      x: 500 + PLACE_RIGHT_GAP,
      y: -20,
    });
  });
});
