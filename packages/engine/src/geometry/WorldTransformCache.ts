import { createCacheScope } from '@repo/shared';
import type { SceneGraphLike } from '../scene/SceneGraphLike';
import type { WorldTransform } from './types';
import { getWorldTransform } from './worldTransform';

interface GraphTransforms {
  version: number;
  readonly values: Map<string, WorldTransform>;
}

export class WorldTransformCache {
  private readonly cacheScope = createCacheScope();
  // This owner caches each scene view at its own version. Weak source keys
  // release expired previews; clear/dispose invalidate every view together.
  // Entries per view are bounded by its nodes and discarded on version change.
  private sources = new WeakMap<SceneGraphLike, GraphTransforms>();

  constructor() {
    this.cacheScope.own(() => {
      this.sources = new WeakMap();
    });
  }

  get(graph: SceneGraphLike, id: string): WorldTransform {
    const version = graph.getVersion();
    let source = this.sources.get(graph);
    if (!source) {
      source = { version, values: new Map() };
      this.sources.set(graph, source);
    } else if (source.version !== version) {
      source.values.clear();
      source.version = version;
    }

    let wt = source.values.get(id);
    if (!wt) {
      wt = getWorldTransform(graph, id);
      source.values.set(id, wt);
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
