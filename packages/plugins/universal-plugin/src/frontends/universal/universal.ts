import type { HostId } from '../../host';
import type { HostBackend } from '../../backends/HostBackend';
import type { DegradeSink } from '../../degrade';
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

/** Optional inputs to {@link createUniversal}. */
export interface CreateUniversalOptions {
  /**
   * A sink for runtime degrade warnings — a lossy-but-continue conversion (a
   * penpot gradient shear, a dash-preset collapse, …) fires this AFTER the commit
   * that landed it. Omit to discard (the default). Never a `window`/console
   * side-effect — the plugin author owns the callback.
   */
  onDegrade?: DegradeSink;
}

export function createUniversal(
  backend: HostBackend,
  opts: CreateUniversalOptions = {},
): Universal {
  const edit: Universal['edit'] = (label, optsOrFn, fn) =>
    runEdit(backend, label, optsOrFn, fn, opts.onDegrade);
  const shortcuts = createShortcuts((label, closure) => edit(label, closure));
  return {
    host: backend.capabilities.host,
    edit,
    ...shortcuts,
  };
}
