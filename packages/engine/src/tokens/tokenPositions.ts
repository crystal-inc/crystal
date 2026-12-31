/**
 * Where a Token stands in its Set, read from the document alone: the order in
 * which its map first held each key. Yjs keeps a key's place when the key is
 * deleted, so a Token brought back by undo stands where it stood, and a store
 * opened later on the same document finds the same order.
 *
 * Canonical-state shadow owned by `TokenStore`, not a cache.
 */

/** Flat Tokens follow a Set's legacy nested ones (see `rebuildSetState`). */
const FLAT_OFFSET = 2 ** 30;
/** One Set's positions, for ordering Tokens across Sets. */
const SET_SPAN = 2 ** 31;

/** The part of a Y.Map that keeps every key it ever held, in that order. */
type KeyHistory = { readonly _map: ReadonlyMap<string, unknown> };

/** The order in which one Y.Map first held its keys. */
export class KeyRanks {
  private readonly ranks = new Map<string, number>();

  /** Ranks of `yMap` as it is now, deleted keys included. */
  static of(yMap: KeyHistory): KeyRanks {
    const ranks = new KeyRanks();
    ranks.reset(yMap);
    return ranks;
  }

  reset(yMap: KeyHistory): void {
    this.ranks.clear();
    this.note(yMap._map.keys());
  }

  /** Keys one transaction touched, in the order it touched them. */
  note(keys: Iterable<string | null>): void {
    for (const key of keys)
      if (key !== null && !this.ranks.has(key))
        this.ranks.set(key, this.ranks.size);
  }

  get(key: string): number | undefined {
    return this.ranks.get(key);
  }
}

export function flatPosition(rank: number): number {
  return FLAT_OFFSET + rank;
}

/** A Set member's position among the members of every Set. */
export function crossSetPosition(setIndex: number, position: number): number {
  return setIndex * SET_SPAN + position;
}
