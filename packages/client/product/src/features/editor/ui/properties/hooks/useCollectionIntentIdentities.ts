import { useMemo, useState } from 'react';
import { createCacheScope, generateId, type CacheScope } from '@repo/shared';
import { useMountEffect } from '@repo/shared/react';
import { sceneTargetKey, type ResolvedSceneTarget } from '@repo/engine/scene';

type Items = ReadonlyMap<string, readonly { readonly referenceId?: string }[]>;
type Targets = readonly Pick<ResolvedSceneTarget, 'target'>[];
interface IdentitySnapshot {
  readonly items: Items;
  readonly targets: Targets;
}
interface Assignments {
  readonly members: ReadonlySet<string>;
  readonly rows: Map<string, Map<number, string>>;
  readonly collapsed: Map<string, string>;
}

/** One mounted collection binding owns its lazy intent handles. Snapshot keys
 * stay weak; each assignment is bounded by that snapshot's selected members and
 * collection rows. No IDs are created on a read/render. Teardown resets the weak
 * index through the shared cache scope and rejects stale callbacks. */
class CollectionIntentIdentities {
  private scope: CacheScope | null = null;
  private snapshots = new WeakMap<IdentitySnapshot, Assignments>();

  mount(): void {
    this.dispose();
    this.scope = createCacheScope();
    this.scope.own(() => {
      this.snapshots = new WeakMap();
    });
  }

  dispose(): void {
    this.scope?.dispose();
    this.scope = null;
  }

  private assignments(snapshot: IdentitySnapshot): Assignments {
    if (!this.scope || this.scope.disposed)
      throw new Error('Collection intent identity owner is unmounted');
    let assigned = this.snapshots.get(snapshot);
    if (!assigned) {
      assigned = {
        members: new Set(
          snapshot.targets.map(({ target }) => sceneTargetKey(target)),
        ),
        rows: new Map(),
        collapsed: new Map(),
      };
      this.snapshots.set(snapshot, assigned);
    }
    return assigned;
  }

  item(
    snapshot: IdentitySnapshot,
    key: string,
    index: number,
  ): string | undefined {
    const assigned = this.assignments(snapshot);
    if (!assigned.members.has(key)) return undefined;
    const item = snapshot.items.get(key)?.[index];
    if (!item) return undefined;
    if (item.referenceId != null) return item.referenceId;
    let rows = assigned.rows.get(key);
    if (!rows) {
      rows = new Map();
      assigned.rows.set(key, rows);
    }
    let id = rows.get(index);
    if (id === undefined) {
      id = generateId();
      rows.set(index, id);
    }
    return id;
  }

  collapse(snapshot: IdentitySnapshot, key: string): string {
    const assigned = this.assignments(snapshot);
    if (!assigned.members.has(key))
      throw new Error('Collection intent target is outside its selection');
    let id = assigned.collapsed.get(key);
    if (id === undefined) {
      id = generateId();
      assigned.collapsed.set(key, id);
    }
    return id;
  }
}

/** Read values eagerly; allocate stable write handles only from an edit callback. */
export function useCollectionIntentIdentities(items: Items, targets: Targets) {
  const snapshot = useMemo(() => ({ items, targets }), [items, targets]);
  const [owner] = useState(() => new CollectionIntentIdentities());
  useMountEffect(() => {
    owner.mount();
    return () => owner.dispose();
  });
  return {
    itemId: (key: string, index: number) => owner.item(snapshot, key, index),
    collapseId: (key: string) => owner.collapse(snapshot, key),
  };
}
