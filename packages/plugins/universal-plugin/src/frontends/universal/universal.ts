import type { HostId } from '../../host';
import type { HostBackend } from '../../backends/HostBackend';
import type { DegradeSink } from '../../degrade';
import type { PageSnapshot } from '../../ir/read';
import { Unavailable } from '../../errors';
import { runEdit, type EditOpts, type EditReturn, type Tx } from './edit';
import { createShortcuts, type Shortcuts } from './shortcuts';

/**
 * The write surface, plus the one read that describes a whole page. `edit()` is
 * the general entry point for multi-step actions; the `Shortcuts`
 * (`createRectangle`, …) are ergonomic one-shots, each a single labeled `edit()`
 * under the hood (so undo grouping + the sync-transactional contract carry over
 * unchanged).
 */
export interface Universal extends Shortcuts {
  readonly host: HostId;
  edit<R extends EditReturn>(
    label: string,
    optsOrFn: EditOpts | ((tx: Tx) => R),
    fn?: (tx: Tx) => R,
  ): Promise<R>;
  /**
   * The current page, read flat by identity and placement — what a READING tool
   * needs before it can say anything about a document.
   *
   * Rejects with {@link Unavailable} on a backend that cannot read a page, which
   * is the SDK's never-silent rule: an author gets a typed refusal naming the
   * host rather than an empty page that looks like an empty document.
   */
  readPage(): Promise<PageSnapshot>;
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

export function createUniversal(backend: HostBackend, opts: CreateUniversalOptions = {}): Universal {
  const edit: Universal['edit'] = (label, optsOrFn, fn) => runEdit(backend, label, optsOrFn, fn, opts.onDegrade);
  const shortcuts = createShortcuts((label, closure) => edit(label, closure));
  const readPage: Universal['readPage'] = async () => {
    const read = backend.getPageSnapshot;
    if (read === undefined) {
      throw new Unavailable('page.read', backend.capabilities.host, 'this backend cannot read a page');
    }
    return read.call(backend);
  };
  return {
    host: backend.capabilities.host,
    edit,
    readPage,
    ...shortcuts,
  };
}
