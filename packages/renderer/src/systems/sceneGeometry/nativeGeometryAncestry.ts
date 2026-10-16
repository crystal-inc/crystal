import {
  readPublishedNativeRevision,
  isPublishedNodeSnapshot,
  type SceneGraphLike,
} from '@repo/engine/scene';
import { createCacheScope } from '@repo/shared';
import type { GeometryReadView } from './types';

const READ_METHODS = [
  'getNode',
  'getParentId',
  'getChildIds',
  'getRootIds',
  'getRevision',
] as const;

interface ReadOwner {
  readonly graph: SceneGraphLike;
  readonly methods: GeometryReadView;
}

// Construction provenance, weakly owned by the adapter. Copies and patched or
// foreign reads cannot grant native authority merely by reporting a revision.
const owners = new WeakMap<GeometryReadView, ReadOwner>();

export function graphGeometryRead(graph: SceneGraphLike): GeometryReadView {
  const read: GeometryReadView = {
    getNode: (id) => graph.getNode(id),
    getParentId: (id) => graph.getNode(id)?.parentId,
    getChildIds: (parentId) => graph.getChildIds(parentId),
    getRootIds: () => graph.getRootIds(),
    getRevision: () => graph.getVersion(),
  };
  owners.set(read, { graph, methods: { ...read } });
  return read;
}

/** One synchronous preparation owns completed acyclic ancestry. Only primitive
 * IDs are retained, at most the visited scene nodes; source changes clear it and
 * the caller disposes in finally. Components and geometry are never retained.
 */
export class NativeGeometryAncestry {
  private readonly scope = createCacheScope();
  private readonly roots = this.scope.map<string, string | null>();
  private version: number | undefined;
  private readonly read: GeometryReadView;
  private readonly owner: ReadOwner;

  private constructor(read: GeometryReadView, owner: ReadOwner) {
    this.read = read;
    this.owner = owner;
  }

  static create(read: GeometryReadView): NativeGeometryAncestry | undefined {
    const owner = owners.get(read);
    if (!owner) return undefined;
    const result = new NativeGeometryAncestry(read, owner);
    if (result.sync()) return result;
    result.dispose();
    return undefined;
  }

  /** Renew after child ordering or another callback boundary, before reuse. */
  sync(): boolean {
    for (const key of READ_METHODS) {
      if (
        Object.getOwnPropertyDescriptor(this.read, key)?.value !==
        this.owner.methods[key]
      ) {
        this.roots.clear();
        return false;
      }
    }
    const source = readPublishedNativeRevision(this.owner.graph);
    if (!source?.complete) {
      this.roots.clear();
      return false;
    }
    if (source.version !== this.version) {
      this.roots.clear();
      this.version = source.version;
    }
    return true;
  }

  /** undefined declines to the caller's scalar walk; null is a missing root.
   * Scope and invalidation use separate instances: an already included subtree
   * does not prove that its ancestors have been added to the invalidation set.
   */
  walk(start: string, visit?: (id: string) => void): string | null | undefined {
    const path = new Set<string>();
    let current: string | null = start;
    let root: string | null = null;
    const version = this.version;
    while (current) {
      if (typeof current !== 'string' || path.has(current)) return undefined;
      if (this.roots.has(current)) {
        root = this.roots.get(current)!;
        break;
      }
      const node = this.read.getNode(current);
      if (!node) {
        root = null;
        break;
      }
      const id = Object.getOwnPropertyDescriptor(node, 'id');
      const parent = Object.getOwnPropertyDescriptor(node, 'parentId');
      if (
        !isPublishedNodeSnapshot(node) ||
        !id ||
        !('value' in id) ||
        id.value !== current ||
        !parent ||
        !('value' in parent) ||
        (parent.value !== null && typeof parent.value !== 'string')
      )
        return undefined;
      visit?.(current);
      path.add(current);
      root = current;
      current = parent.value;
    }
    // A single-node path cannot save ancestry work. Keep flat scenes cheap.
    if (path.size > 1) {
      if (!this.sync() || this.version !== version) return undefined;
      for (const id of path) this.roots.set(id, root);
    }
    return root;
  }

  dispose(): void {
    this.scope.dispose();
  }
}
