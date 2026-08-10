import { describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { projectAutoFitContainer } from '../../../src/rendering/helpers/autoFit';

describe('projectAutoFitContainer', () => {
  it('fails closed instead of publishing non-finite container geometry', () => {
    const group = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const child = createNode('rect', {
      transform: {
        x: 10,
        y: 20,
        width: 30,
        height: 40,
        rotation: 0,
      },
    });
    child.components.transform.width = Number.POSITIVE_INFINITY;

    expect(projectAutoFitContainer(group, [child])).toBeNull();
  });
});
