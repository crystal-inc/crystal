import { createCacheScope } from '@repo/shared';
import { INSTANCE_OVERRIDE_CORE_FLAGS } from '../generated/deltaLayoutV2';
import type { NodeSections } from './collectNodeSections';
import type { FlatComponentProps } from './encodeSections';

type Targets = number | ReadonlySet<number>;

/** References the wire mirror holds, including alternate variants carried in
 * instance sections. Owned by one serializer and reset with its wire ids.
 * Only users with a foreign target or a potential swap target hold entries. */
export class ForeignVariantUsers {
  private readonly scope = createCacheScope();
  private readonly targets = this.scope.map<string, Targets>();
  private readonly users = this.scope.map<number, Set<string>>();
  // Authored targets can be missing, so these edges participate in invalidation
  // only. They never keep a definition on the wire.
  private readonly authoredTargets = this.scope.map<
    string,
    readonly string[]
  >();
  private readonly authoredUsers = this.scope.map<string, Set<string>>();
  /** Instances no definition could be read for, so their targets are unknown. */
  readonly refused = this.scope.set<string>();
  readonly candidates = this.scope.set<string>();
  readonly variantOwners = this.scope.map<number, string>();
  readonly userOwners = this.scope.map<string, string>();

  clear(): void {
    this.scope.clear();
  }

  dispose(): void {
    this.scope.dispose();
  }

  hasTargets(id: string): boolean {
    return this.targets.size > 0 && this.targets.has(id);
  }

  record(id: string, primary: number, sections: NodeSections): void {
    if (primary !== 0 && !this.variantOwners.has(primary)) primary = 0;
    if (!sections.componentProps && !sections.instanceOverrides) {
      this.replace(id, primary);
      return;
    }
    let alternate: Set<number> | undefined;
    const add = (target: number) => {
      if (target !== 0 && target !== primary)
        (alternate ??= new Set()).add(target);
    };
    const addSwaps = (props: FlatComponentProps | undefined) => {
      if (props?.role !== 'instance') return;
      for (const { value } of props.values)
        if (value.kind === 'ref') add(value.target);
    };
    addSwaps(sections.componentProps);
    for (const row of sections.instanceOverrides?.records ?? []) {
      if (row.coreMask & INSTANCE_OVERRIDE_CORE_FLAGS.INSTANCE_VARIANT)
        add(row.instanceVariant);
      addSwaps(row.sections.componentProps);
    }
    if (alternate && primary !== 0) alternate.add(primary);
    this.replace(id, alternate ?? primary);
  }

  forget(id: string): void {
    this.replace(id, 0);
    this.recordAuthoredTargets(id, undefined);
    this.refused.delete(id);
    this.userOwners.delete(id);
  }

  recordAuthoredTargets(
    id: string,
    targets: readonly string[] | undefined,
  ): void {
    if (!targets?.length && this.authoredTargets.size === 0) return;
    const previous = this.authoredTargets.get(id);
    if (
      previous &&
      targets &&
      previous.length === targets.length &&
      previous.every((target, i) => target === targets[i])
    )
      return;
    if (previous) {
      for (const target of previous) {
        const users = this.authoredUsers.get(target);
        users?.delete(id);
        if (users?.size === 0) this.authoredUsers.delete(target);
      }
      this.authoredTargets.delete(id);
    }
    if (!targets?.length) return;
    this.authoredTargets.set(id, targets);
    for (const target of targets) {
      const users = this.authoredUsers.get(target);
      if (users) users.add(id);
      else this.authoredUsers.set(target, new Set([id]));
    }
  }

  authoredUsersOf(setId: string): ReadonlySet<string> | undefined {
    return this.authoredUsers.get(setId);
  }

  *usersOf(variants: Iterable<number>): IterableIterator<string> {
    for (const variant of variants) yield* this.users.get(variant) ?? [];
  }

  private replace(id: string, next: Targets): void {
    const previous = this.targets.get(id) ?? 0;
    if (previous === next) return;
    if (typeof previous === 'number') {
      if (previous !== 0 && !includes(next, previous))
        this.unlink(id, previous);
    } else {
      for (const target of previous)
        if (!includes(next, target)) this.unlink(id, target);
    }
    if (typeof next === 'number') {
      if (next !== 0 && !includes(previous, next)) this.link(id, next);
    } else {
      for (const target of next)
        if (!includes(previous, target)) this.link(id, target);
    }
    if (next === 0) this.targets.delete(id);
    else this.targets.set(id, next);
  }

  private link(id: string, target: number): void {
    const users = this.users.get(target);
    if (users) users.add(id);
    else this.users.set(target, new Set([id]));
  }

  private unlink(id: string, target: number): void {
    const users = this.users.get(target);
    if (!users) return;
    users.delete(id);
    if (users.size === 0) this.users.delete(target);
    const owner = this.variantOwners.get(target);
    if (owner !== undefined) this.candidates.add(owner);
  }
}

function includes(targets: Targets, target: number): boolean {
  return typeof targets === 'number' ? targets === target : targets.has(target);
}
