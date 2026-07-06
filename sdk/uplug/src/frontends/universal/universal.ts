import type { HostId } from '../../host';
import type { HostBackend } from '../../backends/HostBackend';
import { runEdit, type EditOpts, type EditReturn, type Tx } from './edit';
import { createShortcuts, type Shortcuts } from './shortcuts';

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
