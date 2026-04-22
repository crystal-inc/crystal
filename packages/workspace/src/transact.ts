import type * as Y from 'yjs';

/**
 * Run `fn` inside a Y.Doc transaction whose origin is `origin`.
 *
 * Every local mutation in `@repo/workspace` goes through here so the
 * `WorkspaceDoc` instance (passed as `origin`) is recorded consistently —
 * Y.UndoManager uses this to distinguish tracked local edits from other
 * sources. Yjs natively flattens nested `transact` calls into the outer
 * transaction; callers may nest freely.
 */
export function transact(ydoc: Y.Doc, origin: unknown, fn: () => void): void {
  ydoc.transact(fn, origin);
}
