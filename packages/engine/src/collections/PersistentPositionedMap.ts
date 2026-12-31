import { Map as ImmutableMap } from 'immutable';

/** One entry and its place: entries iterate in ascending `position`. */
export interface PositionedEntry<K, V> {
  readonly key: K;
  readonly value: V;
  readonly position: number;
}

/** A block holds at most this many items. A write copies one block per level,
 * so its cost barely grows with the number of entries. */
const WIDTH = 64;

/** Entries, or blocks of them, ascending; `position` is that of the first. */
interface Block<K, V> {
  readonly position: number;
  readonly leaf: boolean;
  readonly items: readonly (PositionedEntry<K, V> | Block<K, V>)[];
}

/**
 * Immutable map whose order is a number each entry carries, not the order of
 * its writes: an entry that is changed, renamed or put back takes the place its
 * position names. Positions are unique within one map; a write that would put
 * two keys in one place throws.
 */
export class PersistentPositionedMap<K, V> implements ReadonlyMap<K, V> {
  readonly #index: ImmutableMap<K, PositionedEntry<K, V>>;
  readonly #root: Block<K, V> | null;

  private constructor(
    index: ImmutableMap<K, PositionedEntry<K, V>>,
    root: Block<K, V> | null,
  ) {
    this.#index = index;
    this.#root = root;
    Object.freeze(this);
  }

  /** From entries in ascending position, each key once. */
  static from<K, V>(
    entries: readonly PositionedEntry<K, V>[],
  ): PersistentPositionedMap<K, V> {
    const index = ImmutableMap<K, PositionedEntry<K, V>>().withMutations(
      (map) => {
        for (const entry of entries) map.set(entry.key, entry);
      },
    );
    return new PersistentPositionedMap(index, blockOf(entries));
  }

  get size(): number {
    return this.#index.size;
  }

  get(key: K): V | undefined {
    return this.#index.get(key)?.value;
  }

  has(key: K): boolean {
    return this.#index.has(key);
  }

  entryAt(key: K): PositionedEntry<K, V> | undefined {
    return this.#index.get(key);
  }

  positionOf(key: K): number | undefined {
    return this.#index.get(key)?.position;
  }

  withEntry(entry: PositionedEntry<K, V>): PersistentPositionedMap<K, V> {
    const { key, value, position } = entry;
    const previous = this.#index.get(key);
    let root = this.#root;
    if (previous && previous.position !== position)
      root = withoutPosition(root!, previous.position);
    else if (previous && Object.is(previous.value, value)) return this;
    return new PersistentPositionedMap(
      this.#index.set(key, entry),
      placed(root, entry),
    );
  }

  without(key: K): PersistentPositionedMap<K, V> {
    const previous = this.#index.get(key);
    if (!previous) return this;
    return new PersistentPositionedMap(
      this.#index.remove(key),
      withoutPosition(this.#root!, previous.position),
    );
  }

  /** All of `removed` leave, then all of `written` arrive, as one edit: a key
   * may arrive in the place another has just left. */
  withChanges(
    removed: readonly K[],
    written: readonly PositionedEntry<K, V>[],
  ): PersistentPositionedMap<K, V> {
    if (removed.length + written.length === 1)
      return written[0]
        ? this.withEntry(written[0])
        : this.without(removed[0]!);
    let index = this.#index;
    /** Places keys leave, until another key takes them. */
    const vacated = new Set<number>();
    for (const key of removed) {
      const previous = index.get(key);
      if (!previous) continue;
      index = index.remove(key);
      vacated.add(previous.position);
    }
    const changed = written.filter((entry) => {
      const previous = index.get(entry.key);
      if (!previous) return true;
      if (previous.position !== entry.position) vacated.add(previous.position);
      else if (Object.is(previous.value, entry.value)) return false;
      return true;
    });
    let root = this.#root;
    for (const entry of changed) {
      index = index.set(entry.key, entry);
      root = placed(root, entry, vacated);
      vacated.delete(entry.position);
    }
    for (const position of vacated)
      root = root && withoutPosition(root, position);
    return index === this.#index
      ? this
      : new PersistentPositionedMap(index, root);
  }

  *entries(): MapIterator<[K, V]> {
    for (const leaf of leaves(this.#root))
      for (const entry of leaf) yield [entry.key, entry.value];
  }

  *keys(): MapIterator<K> {
    for (const leaf of leaves(this.#root))
      for (const entry of leaf) yield entry.key;
  }

  *values(): MapIterator<V> {
    for (const leaf of leaves(this.#root))
      for (const entry of leaf) yield entry.value;
  }

  forEach(
    callbackfn: (value: V, key: K, map: ReadonlyMap<K, V>) => void,
    thisArg?: unknown,
  ): void {
    for (const leaf of leaves(this.#root))
      for (const entry of leaf)
        callbackfn.call(thisArg, entry.value, entry.key, this);
  }

  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries();
  }
}

type Item<K, V> = Block<K, V>['items'][number];

function block<K, V>(leaf: boolean, items: readonly Item<K, V>[]): Block<K, V> {
  return { position: items[0]!.position, leaf, items };
}

function blockOf<K, V>(
  entries: readonly PositionedEntry<K, V>[],
): Block<K, V> | null {
  if (entries.length === 0) return null;
  let level: readonly Item<K, V>[] = entries;
  let leaf = true;
  while (level.length > WIDTH) {
    const above: Block<K, V>[] = [];
    for (let at = 0; at < level.length; at += WIDTH)
      above.push(block(leaf, level.slice(at, at + WIDTH)));
    level = above;
    leaf = false;
  }
  return block(leaf, level === entries ? entries.slice() : level);
}

function* leaves<K, V>(
  root: Block<K, V> | null,
): Generator<readonly PositionedEntry<K, V>[]> {
  if (!root) return;
  if (root.leaf) yield root.items as readonly PositionedEntry<K, V>[];
  else for (const child of root.items) yield* leaves(child as Block<K, V>);
}

/** The last item at or before `position`; -1 when all are after it. */
function lastUpTo<K, V>(
  items: readonly Item<K, V>[],
  position: number,
): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (items[middle]!.position <= position) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** With `entry` at its position; only a place in `vacated` may hold another key. */
function placed<K, V>(
  root: Block<K, V> | null,
  entry: PositionedEntry<K, V>,
  vacated?: ReadonlySet<number>,
): Block<K, V> {
  if (!root) return block(true, [entry]);
  const next = withEntryIn(root, entry, vacated);
  return next.items.length > WIDTH ? block(false, halves(next)) : next;
}

/** May answer one item too many, which its parent (or `placed`) then splits. */
function withEntryIn<K, V>(
  into: Block<K, V>,
  entry: PositionedEntry<K, V>,
  vacated?: ReadonlySet<number>,
): Block<K, V> {
  const items = into.items.slice();
  const at = lastUpTo(items, entry.position);
  if (!into.leaf) {
    const slot = Math.max(at, 0);
    const child = withEntryIn(items[slot] as Block<K, V>, entry, vacated);
    if (child.items.length <= WIDTH) items[slot] = child;
    else items.splice(slot, 1, ...halves(child));
    return block(false, items);
  }
  const present = items[at] as PositionedEntry<K, V> | undefined;
  if (present?.position !== entry.position) items.splice(at + 1, 0, entry);
  else if (present.key === entry.key || vacated?.has(entry.position))
    items[at] = entry;
  else throw new Error(`Position ${entry.position} is already taken`);
  return block(true, items);
}

function halves<K, V>({ leaf, items }: Block<K, V>): Block<K, V>[] {
  const half = items.length >>> 1;
  return [block(leaf, items.slice(0, half)), block(leaf, items.slice(half))];
}

/** Without the entry held at `position`; null when nothing is left. */
function withoutPosition<K, V>(
  from: Block<K, V>,
  position: number,
): Block<K, V> | null {
  const items = from.items.slice();
  const at = lastUpTo(items, position);
  const child = from.leaf
    ? null
    : withoutPosition(items[at] as Block<K, V>, position);
  if (child) {
    items[at] = child;
    joinSmall(items as Block<K, V>[], at);
  } else items.splice(at, 1);
  return items.length > 0 ? block(from.leaf, items) : null;
}

/** A block left small joins a neighbour, so removals leave no tiny blocks. */
function joinSmall<K, V>(siblings: Block<K, V>[], at: number): void {
  if (siblings[at]!.items.length > WIDTH / 4) return;
  const left = at > 0 ? at - 1 : at;
  const [first, second] = [siblings[left]!, siblings[left + 1]];
  if (!second || first.items.length + second.items.length > WIDTH) return;
  siblings.splice(
    left,
    2,
    block(first.leaf, [...first.items, ...second.items]),
  );
}
