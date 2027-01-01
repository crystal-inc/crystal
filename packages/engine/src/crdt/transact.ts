import { measureDevWork } from '@repo/shared';
import * as Y from 'yjs';
import {
  activeTransaction,
  registerEngineTransaction,
} from './yjsTransactions';

/** Neutral refusal marker; hosts supply the permission decision. */
export class LocalMutationDeniedError extends Error {}
// Registration is owned by the exact Y.Doc lifetime, never by a document ID.
const localMutationGuards = new WeakMap<
  Y.Doc,
  Map<'authoring' | 'persistence', { assert: () => void }>
>();
const rollingBack = new WeakSet<Y.Doc>();
export function installLocalMutationGuard(
  ydoc: Y.Doc,
  assert: () => void,
  kind: 'authoring' | 'persistence' = 'authoring',
): () => void {
  const registration = { assert };
  let guards = localMutationGuards.get(ydoc);
  if (!guards) {
    guards = new Map();
    localMutationGuards.set(ydoc, guards);
  }
  guards.set(kind, registration);
  return () => {
    if (guards.get(kind) === registration) guards.delete(kind);
    if (guards.size === 0) localMutationGuards.delete(ydoc);
  };
}
export function assertLocalMutationAllowed(ydoc: Y.Doc): void {
  // Only actual remote Yjs execution is exempt; an origin supplied by a caller is not proof.
  if (activeTransaction(ydoc)?.local === false || rollingBack.has(ydoc)) return;
  for (const guard of localMutationGuards.get(ydoc)?.values() ?? [])
    guard.assert();
}
/** @internal Synchronous compensation exclusively for AtomicContext.rollback. */
export function runLocalMutationRollback(
  ydoc: Y.Doc,
  compensate: () => void,
): void {
  const nested = rollingBack.has(ydoc);
  rollingBack.add(ydoc);
  try {
    compensate();
  } finally {
    if (!nested) rollingBack.delete(ydoc);
  }
}

/**
 * Run `fn` inside a Y.Doc transaction whose origin is `origin`.
 *
 * Every local mutation in `@repo/workspace` goes through here so the
 * `WorkspaceDoc` instance (passed as `origin`) is recorded consistently:
 * Y.UndoManager uses this to distinguish tracked local edits from other
 * sources. Yjs natively flattens nested `transact` calls into the outer
 * transaction; callers may nest freely.
 *
 * For labeled writes (entries that should appear as a single named item in
 * the undo stack), prefer `WorkspaceDoc.atomic`. It wraps this
 * helper with a structured `LocalOrigin` object so observers can read the
 * label off the transaction origin.
 */
export function transact(ydoc: Y.Doc, origin: unknown, fn: () => void): void {
  assertLocalMutationAllowed(ydoc);
  // Nested writes share the outer transaction. Timing every per-node call
  // would make profiling itself scale with selection size.
  if (activeTransaction(ydoc) !== null) {
    ydoc.transact(fn, origin);
    return;
  }
  measureDevWork('yjs.transaction', () => {
    ydoc.transact((transaction) => {
      registerEngineTransaction(transaction);
      measureDevWork('yjs.write-body', fn);
    }, origin);
  });
}

const PART_OF_WRITE = Symbol('part-of-write');

/**
 * Apply one part of a received write that is integrated over several
 * transactions. Every part names the same `write` object, so an observer can
 * tell the parts of one write from separate writes (`writeOfPart`).
 */
export function transactPartOfWrite(
  ydoc: Y.Doc,
  write: object,
  origin: unknown,
  apply: () => void,
): void {
  Y.transact(
    ydoc,
    (transaction) => {
      transaction.meta.set(PART_OF_WRITE, write);
      apply();
    },
    origin,
    false,
  );
}

/** The write `transaction` is only a part of; `undefined` for a whole one. */
export function writeOfPart(transaction: Y.Transaction): object | undefined {
  return transaction.meta.get(PART_OF_WRITE) as object | undefined;
}

/**
 * Discriminator for structured transaction origins.
 *
 * - `local`: user-initiated local write (tracked by UndoManager).
 * - `bootstrap`: seeding writes that must not be undoable.
 * - `undo`: writes produced by `UndoManager.undo/redo`.
 * - `remote`: writes applied from a peer (future multiplayer hook).
 * - `drag`: live-preview writes during a drag/resize gesture. UndoManager
 *               does not track this origin: the gesture's pointerup handler
 *               runs a revert-then-tracked-reapply pair so the whole gesture
 *               lands as a single labeled undo entry (A→B net delta).
 * - `agent`: an update a design run wrote on behalf of this client's user.
 *               Tracked by UndoManager so the user can undo it; one origin
 *               object per run, identified by `runId`.
 */
export type LocalOriginKind =
  'local' | 'bootstrap' | 'undo' | 'remote' | 'drag' | 'agent';

/**
 * Structured transaction origin. Observers can discriminate on `kind` and
 * read the optional `label` off the Y.Doc transaction's `origin`. This is
 * the Yjs-idiomatic way to attach step metadata without stateful side
 * channels (cf. CodeMirror/ProseMirror transaction meta).
 *
 * `host` carries the original identity object (usually the `WorkspaceDoc`)
 * so code that matches origins by reference (e.g. a `trackedOrigins` Set
 * keyed on the WorkspaceDoc instance) can still do so via `origin.host`
 * when the top-level origin is a `LocalOrigin`.
 */
export interface LocalOrigin {
  kind: LocalOriginKind;
  /** Human-readable label attached to the resulting undo stack item. */
  label?: string;
  /** Original identity object: typically the `WorkspaceDoc`. */
  host?: unknown;
  /** The design run that authored the write; set only for `kind: 'agent'`. */
  runId?: string;
}
