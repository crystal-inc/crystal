import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTarget } from '@repo/engine/scene';

import { createLayoutChildBoundEditIntents } from '@/features/editor/core/operations/createLayoutChildEditIntents';

describe('createLayoutChildBoundEditIntents', () => {
  it('detaches the directly authored size-limit binding atomically', () => {
    const node = createTestNode('rect');
    node.id = 'child';

    const intents = createLayoutChildBoundEditIntents(
      nodeSceneTarget(node.id),
      node,
      'horizontal',
      'min',
      48,
    );

    expect(intents).toContainEqual({
      kind: 'clear-binding',
      target: nodeSceneTarget(node.id),
      binding: { kind: 'transform', field: 'minWidth' },
    });
  });

  it('detaches both bounds when last-authored min reconciles max', () => {
    const node = createTestNode('rect', {
      layoutChild: {
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        bounds: {
          horizontal: { min: 40, max: 80 },
          vertical: {},
        },
        participation: 'flow',
      },
    });
    node.id = 'child';

    const intents = createLayoutChildBoundEditIntents(
      nodeSceneTarget(node.id),
      node,
      'horizontal',
      'min',
      120,
    );

    expect(intents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'clear-binding',
          binding: { kind: 'transform', field: 'minWidth' },
        }),
        expect.objectContaining({
          kind: 'clear-binding',
          binding: { kind: 'transform', field: 'maxWidth' },
        }),
      ]),
    );
  });
});
