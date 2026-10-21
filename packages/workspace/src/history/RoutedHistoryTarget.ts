/**
 * One `HistoryTarget` over several stores, routed by the first segment of an
 * entity path: a compact-backed workspace keeps its scene and tokens in the
 * compact document (paths `[kind, id, …]`) and its plugin data in the
 * resource Y.Doc (paths `['pluginData', …]`), and ONE history entry may
 * carry steps of both — undo inverts them together.
 *
 * `transact` opens every store's transaction, outermost first, so the writes
 * one inversion makes land as one batch per store under history's origin.
 * Instances are opaque to history; each is answered by the store that
 * produced it.
 */
import type {
  EntityInstance,
  HistoryEntityPath,
  HistoryTarget,
  HistoryValue,
  InstanceRestore,
  TextChange,
  Unresolved,
} from '@repo/engine/history';

export interface HistoryRoute {
  /** Does this store own entities whose path starts with `segment`? */
  readonly owns: (segment: string | undefined) => boolean;
  readonly target: HistoryTarget;
}

export class RoutedHistoryTarget implements HistoryTarget {
  private readonly routes: readonly HistoryRoute[];
  private readonly owners = new WeakMap<object, HistoryTarget>();

  constructor(routes: readonly HistoryRoute[]) {
    this.routes = routes;
  }

  private route(path: HistoryEntityPath): HistoryTarget {
    const segment = path[0];
    for (const route of this.routes) if (route.owns(segment)) return route.target;
    return this.routes[this.routes.length - 1]!.target;
  }

  transact(origin: object, fn: () => void): void {
    const open = (at: number): void => {
      if (at === this.routes.length) fn();
      else this.routes[at]!.target.transact(origin, () => open(at + 1));
    };
    open(0);
  }

  readProperty(entity: HistoryEntityPath, key: string): HistoryValue {
    return this.route(entity).readProperty(entity, key);
  }

  writeProperty(entity: HistoryEntityPath, key: string, value: HistoryValue): void {
    this.route(entity).writeProperty(entity, key, value);
  }

  currentInstance(entity: HistoryEntityPath): EntityInstance | null | Unresolved {
    const target = this.route(entity);
    const instance = target.currentInstance(entity);
    if (instance !== null && typeof instance === 'object') this.owners.set(instance, target);
    return instance;
  }

  sameInstance(current: EntityInstance, recorded: EntityInstance): boolean {
    const owner = this.owners.get(current);
    return owner ? owner.sameInstance(current, recorded) : false;
  }

  removeInstance(entity: HistoryEntityPath): void {
    this.route(entity).removeInstance(entity);
  }

  restoreInstances(restores: readonly InstanceRestore[]): boolean {
    const byTarget = new Map<HistoryTarget, InstanceRestore[]>();
    for (const restore of restores) {
      const target = this.route(restore.entity);
      let list = byTarget.get(target);
      if (!list) byTarget.set(target, (list = []));
      list.push(restore);
    }
    let changed = false;
    for (const [target, list] of byTarget) if (target.restoreInstances(list)) changed = true;
    return changed;
  }

  revertText(entity: HistoryEntityPath, change: TextChange): boolean {
    return this.route(entity).revertText(entity, change);
  }

  textChangeIsLive(entity: HistoryEntityPath, change: TextChange): boolean {
    return this.route(entity).textChangeIsLive(entity, change);
  }
}
