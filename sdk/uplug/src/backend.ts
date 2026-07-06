import type { HostId } from './host';
import type { Capabilities } from './capabilities';
import { type NodeId, type NodeSnapshot, type Operation } from './ir/operation';
import { runEdit, type EditOpts, type EditReturn, type Tx } from './edit';
import { createShortcuts, type Shortcuts } from './shortcuts';

export interface HostBackend {
  readonly capabilities: Capabilities;
  hydrate(ids: readonly NodeId[]): Promise<ReadonlyMap<NodeId, NodeSnapshot>>;
  selection(): Promise<readonly NodeId[]>;
  commit(label: string, ops: Operation[]): Promise<void>;
  newId(): NodeId;
}

/**
 * The write surface. `edit()` is the general entry point for multi-step actions;
 * the `Shortcuts` (`createRectangle`, …) are ergonomic one-shots, each a single
 * labeled `edit()` under the hood (so undo grouping + the sync-transactional
 * contract carry over unchanged).
 */
export interface Universal extends Shortcuts {
  readonly host: HostId;
  edit<R extends EditReturn>(
    label: string,
    optsOrFn: EditOpts | ((tx: Tx) => R),
    fn?: (tx: Tx) => R,
  ): Promise<R>;
}

export function createUniversal(backend: HostBackend): Universal {
  const edit: Universal['edit'] = (label, optsOrFn, fn) => runEdit(backend, label, optsOrFn, fn);
  const shortcuts = createShortcuts((label, closure) => edit(label, closure));
  return {
    host: backend.capabilities.host,
    edit,
    ...shortcuts,
  };
}
