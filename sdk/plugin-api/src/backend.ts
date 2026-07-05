import type { HostId } from './host';
import type { Capabilities } from './capabilities';
import { type NodeId, type NodeSnapshot, type Operation } from './operation';
import { runEdit, type EditOpts, type EditReturn, type Tx } from './edit';

export interface HostBackend {
  readonly capabilities: Capabilities;
  hydrate(ids: readonly NodeId[]): Promise<ReadonlyMap<NodeId, NodeSnapshot>>;
  selection(): Promise<readonly NodeId[]>;
  commit(label: string, ops: Operation[]): Promise<void>;
  newId(): NodeId;
}

export interface Universal {
  readonly host: HostId;
  edit<R extends EditReturn>(
    label: string,
    optsOrFn: EditOpts | ((tx: Tx) => R),
    fn?: (tx: Tx) => R,
  ): Promise<R>;
}

export function createUniversal(backend: HostBackend): Universal {
  return {
    host: backend.capabilities.host,
    edit: (label, optsOrFn, fn) => runEdit(backend, label, optsOrFn, fn),
  };
}
