import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { LocalScene } from '../../../src/scene/LocalScene';

const order = fc.shuffledSubarray([0, 1, 2, 3], { minLength: 4, maxLength: 4 });

it.prop([order, order, order])(
  'normal previews dominate background regardless of acquisition, write and pruning order',
  (acquisition, writes, pruning) => {
    const graph = createStandaloneSceneGraph();
    const node = createTestNode('rect');
    graph.addNode(node);
    const scene = new LocalScene(graph);
    const owners = acquisition.map((id) => ({
      id,
      capability: scene.forOwner(String(id), {
        role: id < 2 ? 'derived-background' : 'normal',
      }),
    }));
    for (const id of writes)
      owners
        .find((owner) => owner.id === id)!
        .capability.replaceOverride(node.id, {
          transform: { width: 1000 + id },
        });
    const lastNormal = writes.filter((id) => id >= 2).at(-1)!;
    expect(scene.getEffectiveNode(node.id)?.components.transform.width).toBe(
      1000 + lastNormal,
    );
    for (const id of pruning)
      owners
        .find((owner) => owner.id === id)!
        .capability.replaceOverride(node.id, {});
    // Empty-state pruning must not turn the reinserted background into a normal owner.
    scene.forOwner('2').replaceOverride(node.id, { transform: { width: 222 } });
    scene.forOwner('0').replaceOverride(node.id, { transform: { width: 444 } });
    expect(scene.getEffectiveNode(node.id)?.components.transform.width).toBe(
      222,
    );
    graph.destroy();
  },
);
