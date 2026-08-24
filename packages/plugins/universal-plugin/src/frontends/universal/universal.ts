import type { HostId } from '../../host';
import type { HostBackend } from '../../backends/HostBackend';
import type { DegradeSink } from '../../degrade';
import type { PageNodeRead, PageSnapshot } from '../../ir/read';
import type { NodeId } from '../../ir/operation';
import { Unavailable } from '../../errors';
import { runEdit, type EditOpts, type EditReturn, type Tx } from './edit';
import { createShortcuts, type Shortcuts } from './shortcuts';

/**
 * The write surface, plus the reads that describe a document. `edit()` is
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
   * One page's whole tree — identity, placement, hierarchy and the values the
   * neutral model can carry. What a READING tool needs before it can say
   * anything about a document.
   *
   * `pageId` names a page other than the current one, for a tool that watches
   * one page while the user works on another.
   *
   * Rejects with {@link Unavailable} on a backend that cannot read a page, which
   * is the SDK's never-silent rule: an author gets a typed refusal naming the
   * host rather than an empty page that looks like an empty document.
   */
  readPage(pageId?: string): Promise<PageSnapshot>;
  /**
   * The SAME read, narrowed to an id list.
   *
   * For a tool that is told WHICH nodes changed and does not want to pay for a
   * whole page to find out how — the read that makes a page read happen once per
   * connection rather than once per change.
   *
   * A node that is not there is simply ABSENT from the result rather than an
   * error: an id list is a question, and "it is gone" is an answer to it. A node
   * the neutral model cannot carry is in `dropped`, exactly as in a page read.
   */
  readNodes(ids: readonly NodeId[]): Promise<PageNodeRead>;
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
  const readPage: Universal['readPage'] = async (pageId) => {
    const read = backend.getPageSnapshot;
    if (read === undefined) {
      throw new Unavailable('page.read', backend.capabilities.host, 'this backend cannot read a page');
    }
    return read.call(backend, pageId);
  };
  const readNodes: Universal['readNodes'] = async (ids) => {
    // The SAME port as `readPage`, deliberately: two reads that answered the
    // same question differently would be two descriptions of one document, free
    // to disagree. A backend that cannot read a page cannot read part of one.
    const read = backend.getPageNodes;
    if (read === undefined) {
      throw new Unavailable('page.read', backend.capabilities.host, 'this backend cannot read a page');
    }
    return read.call(backend, ids);
  };
  return {
    host: backend.capabilities.host,
    edit,
    readPage,
    readNodes,
    ...shortcuts,
  };
}
