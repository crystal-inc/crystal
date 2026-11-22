import { expect, vi } from 'vitest';
import type { WorldTransformCache } from '@repo/engine/geometry';
import type {
  ComponentIndexChange,
  ComponentIndexReader,
  LocalScene,
} from '@repo/engine/scene';
import { emptyComponentIndex } from '../../_sceneSelection';

interface CleanupFixture {
  owner: { read(): unknown; dispose(): void };
  live: { components: ComponentIndexReader };
  ctx: { localScene: LocalScene; worldTransformCache: WorldTransformCache };
  graph: { destroy(): void };
}

export function assertChromeCleanup(
  first: unknown,
  f: CleanupFixture,
  options: {
    cacheSlots: readonly string[];
    disposedError: string;
    /** How many LocalScene subscriptions the owner holds; each stops once. */
    localSubscriptions?: number;
    readDisposed?: () => unknown;
  },
) {
  const localStop = vi.fn(() => {
    throw first;
  });
  const componentStop = vi.fn(() => {
    throw new Error('component-unsubscribe');
  });
  let lateLocal: (() => void) | undefined;
  let lateComponent: (() => void) | undefined;
  const subscription = vi
    .spyOn(f.ctx.localScene, 'subscribe')
    .mockImplementation((notify) => {
      lateLocal = () =>
        notify({ revision: 1, owner: null, kind: 'batch', affectedIds: [] });
      return localStop;
    });
  const components = {
    ...emptyComponentIndex,
    subscribeComponentIndex: (
      notify: (change: ComponentIndexChange) => void,
    ) => {
      lateComponent = () =>
        notify({ pageId: 'page', componentSetIds: new Set() });
      return componentStop;
    },
  };
  f.live.components = components;
  const releasedCaches = () => {
    for (const slot of options.cacheSlots)
      expect(Reflect.get(f.owner, slot).current).toBeNull();
  };
  try {
    f.owner.read();
    let caught = false;
    let thrown: unknown;
    try {
      f.owner.dispose();
    } catch (error) {
      caught = true;
      thrown = error;
    }
    expect(caught).toBe(true);
    expect(thrown).toBe(first);
    expect(localStop).toHaveBeenCalledTimes(options.localSubscriptions ?? 1);
    expect(componentStop).toHaveBeenCalledTimes(1);
    expect(Reflect.get(f.owner, 'scope').disposed).toBe(true);
    releasedCaches();
    const registry = Reflect.get(Reflect.get(f.owner, 'sources'), 'state');
    expect(registry.invalidate).toBeNull();
    for (const source of [registry.local, registry.components]) {
      expect(source.source).toBeNull();
      expect(source.token).toBeNull();
      expect(source.stop).toBeNull();
    }
    lateLocal?.();
    lateComponent?.();
    releasedCaches();
    expect(options.readDisposed ?? (() => f.owner.read())).toThrow(
      options.disposedError,
    );
    expect(() => f.owner.dispose()).not.toThrow();
    expect(localStop).toHaveBeenCalledTimes(options.localSubscriptions ?? 1);
    expect(componentStop).toHaveBeenCalledTimes(1);
  } finally {
    subscription.mockRestore();
    f.ctx.worldTransformCache.dispose();
    f.ctx.localScene.clearAll();
    f.graph.destroy();
  }
}
