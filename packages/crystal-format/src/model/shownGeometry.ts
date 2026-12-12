import { sameDocumentJson } from './canonical';
import { canonicalNumber } from './numbers';
import type { CrystalAttrs, CrystalDocument, CrystalNode } from './types';

/**
 * Where a node really is, as a reader was shown it: its `x y w h` after auto layout and text
 * sizing, in its parent's space. A stored `x y w h` is only the input to those; inside a layout
 * frame a flow child's position, and any hug / fill / auto-sized dimension, is their output.
 *
 * Only the fields whose resolved value differs from the stored one are held (rounded to
 * hundredths, as shown), so an empty map means the stored values are the true ones.
 */
export type ShownGeometry = Readonly<{
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}>;

/** A resolved local box: the engine's transform fields a layout pass may move. */
export type ResolvedBox = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
}>;

type Field = 'x' | 'y' | 'w' | 'h';
const FIELDS: readonly Field[] = ['x', 'y', 'w', 'h'];
const BOX_FIELD: Readonly<Record<Field, keyof ResolvedBox>> = {
  x: 'x',
  y: 'y',
  w: 'width',
  h: 'height',
};

/**
 * The node's own attributes that decide whether a field is laid out or stated. When one of them
 * changes between what was shown and what is written, the field becomes (or stops being) a value
 * the node states, so the shown value is the one to keep. `layout` counts by presence: a row
 * turned into a column still lays out its children.
 */
const DRIVERS: Readonly<Record<Field, readonly string[]>> = {
  x: ['absolute'],
  y: ['absolute'],
  w: ['absolute', 'sizeW', 'wSizing', 'autoResize'],
  h: ['absolute', 'sizeH', 'hSizing', 'autoResize'],
};
/** The node's own sizing attribute that lets its parent's layout decide that dimension. */
const ITEM_SIZING: Readonly<Partial<Record<Field, string>>> = {
  w: 'sizeW',
  h: 'sizeH',
};

const hasLayout = (node: CrystalNode | undefined): boolean =>
  node?.attrs.layout !== undefined;

/** Shown values are hundredths of a pixel: finer than any layout result a reader acts on. */
const shown = (value: number): number =>
  canonicalNumber(Math.round(value * 100) / 100);

/**
 * The fields of `ids` (default: every node in `boxes`) whose resolved value differs from the
 * stored one by at least a hundredth. Non-finite values and nodes not in `doc` are skipped.
 */
export function shownGeometry(
  doc: CrystalDocument,
  boxes: ReadonlyMap<string, ResolvedBox>,
  ids: Iterable<string> = boxes.keys(),
): Map<string, ShownGeometry> {
  const result = new Map<string, ShownGeometry>();
  for (const id of ids) {
    const node = doc.nodes.get(id);
    const box = boxes.get(id);
    if (!node || !box || result.has(id)) continue;
    const entry: { -readonly [K in Field]?: number } = {};
    for (const field of FIELDS) {
      const resolved = box[BOX_FIELD[field]];
      const stored = node.attrs[field];
      if (!Number.isFinite(resolved) || typeof stored !== 'number') continue;
      if (Math.abs(resolved - stored) >= 0.01) entry[field] = shown(resolved);
    }
    if (Object.keys(entry).length) result.set(id, entry);
  }
  return result;
}

/** `doc` with each shown node's `x y w h` replaced by what it was shown as: the document a reader sees. */
export function withShownGeometry(
  doc: CrystalDocument,
  geometry: ReadonlyMap<string, ShownGeometry>,
): CrystalDocument {
  if (geometry.size === 0) return doc;
  const nodes = new Map(doc.nodes);
  for (const [id, entry] of geometry) {
    const node = doc.nodes.get(id);
    if (node) nodes.set(id, { ...node, attrs: { ...node.attrs, ...entry } });
  }
  return { ...doc, nodes };
}

/**
 * The reader's `candidate` with the geometry it was shown turned back into what `base` stores,
 * so text written from a read means what the reader meant:
 *
 * - a field echoed as shown is no change: it gets `base`'s stored value back, so an unchanged
 *   read written back is no edit, a layout-flow position is never stored and a hug or fill size
 *   never becomes fixed;
 * - when an attribute that decides the field changed (`absolute`; for a size also `sizeW` /
 *   `sizeH`, `wSizing` / `hSizing`, `autoResize` and whether the node has a `layout`; for a
 *   position, and a hug / fill size, whether the parent has a `layout`) the field now states the node's
 *   place or size, so an unwritten (still stored) value becomes the shown one: the element stays
 *   where, and as large as, it was seen;
 * - any other value the reader wrote is kept as written.
 *
 * Only nodes held by both documents under the same parent are touched; a node moved elsewhere
 * keeps what the reader wrote, since its shown position was in another parent's space.
 */
export function restoreShownGeometry(
  base: CrystalDocument,
  candidate: CrystalDocument,
  geometry: ReadonlyMap<string, ShownGeometry>,
): CrystalDocument {
  let nodes: Map<string, CrystalNode> | null = null;
  for (const [id, entry] of geometry) {
    const was = base.nodes.get(id);
    const now = candidate.nodes.get(id);
    if (
      !was ||
      !now ||
      was.type !== now.type ||
      was.pageId !== now.pageId ||
      was.parentId !== now.parentId
    )
      continue;
    const parentLayoutChanged =
      was.parentId !== null &&
      hasLayout(base.nodes.get(was.parentId)) !==
        hasLayout(candidate.nodes.get(was.parentId));
    const ownLayoutChanged = hasLayout(was) !== hasLayout(now);
    let attrs: Record<string, CrystalAttrs[string]> | null = null;
    for (const field of FIELDS) {
      const seen = entry[field];
      const stored = was.attrs[field];
      const written = now.attrs[field];
      if (
        seen === undefined ||
        typeof stored !== 'number' ||
        typeof written !== 'number'
      )
        continue;
      const sizing = ITEM_SIZING[field];
      const driven =
        DRIVERS[field].some(
          (attr) => !sameDocumentJson(was.attrs[attr], now.attrs[attr]),
        ) ||
        (sizing === undefined
          ? parentLayoutChanged
          : ownLayoutChanged ||
            (parentLayoutChanged &&
              (was.attrs[sizing] !== undefined ||
                now.attrs[sizing] !== undefined)));
      const same = (a: number, b: number) =>
        canonicalNumber(a) === canonicalNumber(b);
      const next = driven
        ? same(written, stored)
          ? seen
          : written
        : same(written, seen)
          ? stored
          : written;
      if (next !== written) (attrs ??= { ...now.attrs })[field] = next;
    }
    if (attrs) (nodes ??= new Map(candidate.nodes)).set(id, { ...now, attrs });
  }
  return nodes ? { ...candidate, nodes } : candidate;
}
