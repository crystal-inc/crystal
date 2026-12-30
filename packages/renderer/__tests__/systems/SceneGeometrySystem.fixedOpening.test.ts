import { describe, expect, it } from 'vitest';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import {
  allDirty,
  compare,
  drain,
  fixture,
  source,
} from './invariants/_fixedFreeGeometryFixture';

describe('first projection after binding', () => {
  it('indexes unchanged fixed boxes without a solve, then constrains a resize', () => {
    const seed = source('rect', 'free', 15, 3);
    const a = fixture(seed);
    const b = fixture(seed);
    const system = new SceneGeometrySystem();
    try {
      system.init(a.context);
      system.update(allDirty());
      expect(system.takeFrameStats().passes).toBe(0);
      for (const owner of [a, b])
        owner.graph.updateComponent('p', 'transform', { width: 650 });
      system.update(drain(a.graph));
      b.system.update(drain(b.graph));
      expect(system.takeFrameStats().passes).toBeGreaterThan(0);
      expect(a.local.getEffectiveNode('c')!.components.transform.x).toBe(180);
      compare({ ...a, system }, b);
    } finally {
      system.destroy();
      a.close();
      b.close();
    }
  });

  it.each(['text', 'group', 'flex', 'resize', 'presence'] as const)(
    'takes the ordinary path for %s',
    (kind) => {
      const owner = fixture(
        source(
          kind === 'text' ? 'text' : 'rect',
          kind === 'group' || kind === 'flex' ? kind : 'free',
        ),
      );
      const system = new SceneGeometrySystem();
      try {
        system.init(owner.context);
        if (kind === 'resize')
          owner.graph.updateComponent('p', 'transform', { width: 650 });
        if (kind === 'presence') owner.setPresence(true);
        system.update(allDirty());
        expect(system.takeFrameStats().passes).toBeGreaterThan(0);
      } finally {
        system.destroy();
        owner.close();
      }
    },
  );
});
