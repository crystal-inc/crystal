import type {
  PersistentPositionedMap,
  PositionedEntry,
} from '../collections/PersistentPositionedMap';
import type { MaterializedToken } from './types';

/** The Token each path resolves to, in document order. */
export type FlatContext = PersistentPositionedMap<string, MaterializedToken>;
export type FlatContextEntry = PositionedEntry<string, MaterializedToken>;

/**
 * The paths whose Token comes from an enabled Set, as a view of the flat
 * context: a path is enabled exactly when its Token's Set is, so there is no
 * second list to keep.
 */
export class EnabledPaths implements ReadonlySet<string> {
  readonly #context: FlatContext;
  readonly #enabledSets: ReadonlySet<string>;
  readonly #size: number;

  private constructor(
    context: FlatContext,
    enabledSets: ReadonlySet<string>,
    size: number,
  ) {
    this.#context = context;
    this.#enabledSets = enabledSets;
    this.#size = size;
    Object.freeze(this);
  }

  static of(
    context: FlatContext,
    enabledSets: ReadonlySet<string>,
  ): EnabledPaths {
    let size = 0;
    for (const token of context.values())
      if (enabledSets.has(token.setId)) size += 1;
    return new EnabledPaths(context, enabledSets, size);
  }

  /**
   * After the context `before` lost the paths `gone` and took the entries
   * `placed`. The same object while no enabled path came, went or changed
   * place: a value change leaves it alone.
   */
  refreshed(
    before: FlatContext,
    gone: readonly string[],
    placed: readonly FlatContextEntry[],
    after: FlatContext,
  ): EnabledPaths {
    let size = this.#size;
    let moved = false;
    const compare = (path: string, entry: FlatContextEntry | undefined) => {
      const was = this.enabledPosition(before.entryAt(path));
      const is = this.enabledPosition(entry);
      if (was === is) return;
      moved = true;
      if (was === undefined) size += 1;
      if (is === undefined) size -= 1;
    };
    for (const path of gone) compare(path, undefined);
    for (const entry of placed) compare(entry.key, entry);
    return moved ? new EnabledPaths(after, this.#enabledSets, size) : this;
  }

  private enabledPosition(
    entry: FlatContextEntry | undefined,
  ): number | undefined {
    return entry && this.#enabledSets.has(entry.value.setId)
      ? entry.position
      : undefined;
  }

  get size(): number {
    return this.#size;
  }

  has(path: string): boolean {
    const token = this.#context.get(path);
    return token !== undefined && this.#enabledSets.has(token.setId);
  }

  *keys(): SetIterator<string> {
    for (const [path, token] of this.#context)
      if (this.#enabledSets.has(token.setId)) yield path;
  }

  values(): SetIterator<string> {
    return this.keys();
  }

  *entries(): SetIterator<[string, string]> {
    for (const path of this.keys()) yield [path, path];
  }

  forEach(
    callbackfn: (
      value: string,
      value2: string,
      set: ReadonlySet<string>,
    ) => void,
    thisArg?: unknown,
  ): void {
    for (const path of this.keys()) callbackfn.call(thisArg, path, path, this);
  }

  [Symbol.iterator](): SetIterator<string> {
    return this.keys();
  }
}
