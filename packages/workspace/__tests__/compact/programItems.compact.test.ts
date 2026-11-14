import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import type { Effect, Fill } from '@repo/paint';
import { WorkspaceTesting } from '../../src/testing';

const fill: Fill = {
  paint: {
    type: 'program',
    programId: 'prog-1',
    inputs: { speed: [1, 2], on: true, tint: 0.5 },
  },
  opacity: 1,
  visible: true,
  referenceId: 'f1',
};

const effect: Effect = {
  type: 'program',
  programId: 'prog-2',
  inputs: { amount: 3, origin: [0.5, 0.25] },
  visible: true,
  referenceId: 'e1',
};

describe('program items on the compact store', () => {
  it('program fill and effect round-trip through CompactSceneGraph', async () => {
    const doc = await WorkspaceTesting.openCompact({ workspaceId: 'prog1' });
    const graph = doc.getPages()[0]!.sceneGraph;
    const node = {
      ...createTestNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'n1',
      name: 'n1',
    };
    await doc.atomic('Add', () => graph.addNode(node));
    await doc.atomic('Program', () => {
      graph.insertCollectionItem('n1', 'fills', fill);
      graph.insertCollectionItem('n1', 'effects', effect);
    });
    const read = graph.getNode('n1')!;
    expect(read.components.fills!.fills.at(-1)).toEqual(fill);
    expect(read.components.effects!.effects[0]).toEqual(effect);
    await doc.destroy();
  });
});
