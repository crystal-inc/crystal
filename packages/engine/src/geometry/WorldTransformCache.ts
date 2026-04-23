import type { SceneGraphLike } from "../scene/SceneGraphLike";
import type { WorldTransform } from './types';
import { getWorldTransform } from './worldTransform';

export class WorldTransformCache {
  private cache = new Map<string, WorldTransform>();
  private cachedVersion = -1;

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
    this.cache.clear();
    this.cachedVersion = -1;
  }
}
