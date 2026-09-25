import { createCacheScope } from '@repo/shared';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { WorldTransform } from './types';
import { getWorldTransform } from './worldTransform';

export class WorldTransformCache {
  private readonly cacheScope = createCacheScope();
  private readonly cache = this.cacheScope.map<string, WorldTransform>();
  private cachedVersion = -1;

  constructor() {
    this.cacheScope.own(() => {
      this.cachedVersion = -1;
    });
  }

  get(graph: SceneGraphLike, id: string): WorldTransform {
    const v = graph.getVersion();
    if (v !== this.cachedVersion) {
      this.cache.clear();
      this.cachedVersion = v;
    }

    let wt = this.cache.get(id);
    if (!wt) {
      wt = getWorldTransform(graph, id);
      this.cache.set(id, wt);
    }
    return wt;
  }

  clear(): void {
    this.cacheScope.clear();
  }

  dispose(): void {
    this.cacheScope.dispose();
  }
}
