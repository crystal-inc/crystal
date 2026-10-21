import * as Y from 'yjs';

type DeleteSet = ReturnType<typeof Y.decodeUpdate>['ds'];

/**
 * Whether every deletion in `carried` already lies inside `known`. A range
 * that cannot be measured counts as uncovered: the answer is used to decide
 * that bytes need not be sent, so it must fail toward sending them.
 */
export function deleteSetCovers(known: DeleteSet, carried: DeleteSet): boolean {
  for (const [clientId, ranges] of carried.clients) {
    const knownRanges = [...(known.clients.get(clientId) ?? [])].sort(
      (a, b) => a.clock - b.clock,
    );
    for (const range of ranges) {
      let covered = range.clock;
      const end = range.clock + range.len;
      if (
        !Number.isSafeInteger(covered) ||
        !Number.isSafeInteger(end) ||
        range.len <= 0
      )
        return false;
      for (const knownRange of knownRanges) {
        const knownEnd = knownRange.clock + knownRange.len;
        if (
          !Number.isSafeInteger(knownRange.clock) ||
          !Number.isSafeInteger(knownEnd) ||
          knownRange.len <= 0
        )
          return false;
        if (knownRange.clock > covered) break;
        covered = Math.max(covered, knownEnd);
        if (covered >= end) break;
      }
      if (covered < end) return false;
    }
  }
  return true;
}

/**
 * The proof that retires a queued update without sending it: a document that
 * holds every struct below `stateVector` and every deletion `deletions`
 * carries already contains everything the update would write. Bytes that do
 * not decode are never covered.
 *
 * `deletions` is decoded once, so one proof can be checked against a whole
 * queue of updates.
 */
export function createUpdateCoverage(
  stateVector: Uint8Array,
  deletions: Uint8Array,
): (update: Uint8Array) => boolean {
  let known: DeleteSet | null = null;
  return (update) => {
    try {
      if (Y.decodeUpdate(Y.diffUpdate(update, stateVector)).structs.length)
        return false;
      const carried = Y.decodeUpdate(update).ds;
      if (carried.clients.size === 0) return true;
      known ??= Y.decodeUpdate(deletions).ds;
      return deleteSetCovers(known, carried);
    } catch {
      return false;
    }
  };
}

/**
 * Marks an update as a catch-up: everything a document at `stateVector` held
 * that the server lacked, with that document's whole delete set. Once the
 * server accepts it, the server holds at least that document's state, so the
 * update's own bytes plus `stateVector` prove which queued updates it covers.
 */
export type CatchUpBasis = Readonly<{ stateVector: Uint8Array }>;
