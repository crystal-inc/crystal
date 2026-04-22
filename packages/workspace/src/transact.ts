import type * as Y from 'yjs';

/**
 * Sentinel origin for migration runner writes. Distinct `Symbol` so it can
 * never collide with a `WorkspaceDoc` instance (used as the local-user
 * origin) and is excluded from `UndoManager.trackedOrigins`.
 */
export const MIGRATION_ORIGIN: unique symbol = Symbol('migration');

/**
 * Run `fn` inside a Y.Doc transaction whose origin is `origin`.
 *
 * Every local mutation in `@repo/workspace` goes through here so the
 * `WorkspaceDoc` instance (passed as `origin`) is recorded consistently —
 * Y.UndoManager uses this to distinguish tracked local edits from remote,
 * migration, or undo-internal writes. Yjs natively flattens nested
 * `transact` calls into the outer transaction; callers may nest freely.
 */
export function transact(ydoc: Y.Doc, origin: unknown, fn: () => void): void {
  ydoc.transact(fn, origin);
}
