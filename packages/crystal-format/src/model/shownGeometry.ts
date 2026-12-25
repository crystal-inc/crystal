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
 *
 * `dx` / `dy` are not shown: they turn a shown position into a stored one where the two are in
 * different spaces. A `Group` is drawn where what it holds is, so its shown box starts at its
 * content while its children store positions from the group's stored origin.
 */
export type ShownGeometry = Readonly<{
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  dx?: number;
  dy?: number;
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
/** The offset that turns a shown position into a stored one, by field. */
const SHIFT: Readonly<Partial<Record<Field, 'dx' | 'dy'>>> = {
  x: 'dx',
  y: 'dy',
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
 * Whether `resolved` is only `stored` snapped to whole pixels, as a projection that builds its
 * scene through the document's write path stores most node types (a positive extent never below
 * one). That is the projection's precision, not where layout put the node: showing it would hide
 * the stored value, so a reader writing that whole number on purpose (over a fractional value it
 * wrote itself) would read as echoing it back, and the write would be dropped.
 */
const snappedOnly = (field: Field, stored: number, resolved: number): boolean =>
  !Number.isInteger(stored) &&
  resolved ===
    (field === 'w' || field === 'h'
      ? stored > 0
        ? Math.max(1, Math.round(stored))
        : Math.round(stored)
      : Math.round(stored));

/**
 * How far a Group's stored origin is from where it is drawn, per axis: its box starts at what it
 * holds. Read off a child, whose box is in the group's drawn space while it stores a position
 * from the group's stored origin. Any other node, or a group with no resolved child, is 0.
 */
function contentOffset(
  doc: CrystalDocument,
  boxes: ReadonlyMap<string, ResolvedBox>,
  id: string,
  axis: 'x' | 'y',
  memo: Map<string, number>,
): number {
  const key = `${axis}:${id}`;
  const known = memo.get(key);
  if (known !== undefined) return known;
  let offset = 0;
  memo.set(key, offset);
  if (doc.nodes.get(id)?.type === 'group')
    for (const childId of doc.childOrder.get('node:' + id) ?? []) {
      const child = doc.nodes.get(childId);
      const box = boxes.get(childId);
      const stored = child?.attrs[axis];
      if (!box || typeof stored !== 'number' || !Number.isFinite(box[axis]))
        continue;
      offset =
        stored + contentOffset(doc, boxes, childId, axis, memo) - box[axis];
      break;
    }
  memo.set(key, offset);
  return offset;
}

/**
 * The fields of `ids` (default: every node in `boxes`) whose resolved value differs from the
 * stored one by at least a hundredth. Non-finite values and nodes not in `doc` are skipped.
 * `boxes` should hold every resolved node, not only `ids`: a group's offset is read off its children.
 */
export function shownGeometry(
  doc: CrystalDocument,
  boxes: ReadonlyMap<string, ResolvedBox>,
  ids: Iterable<string> = boxes.keys(),
): Map<string, ShownGeometry> {
  const result = new Map<string, ShownGeometry>();
  const memo = new Map<string, number>();
  for (const id of ids) {
    const node = doc.nodes.get(id);
    const box = boxes.get(id);
    if (!node || !box || result.has(id)) continue;
    const entry: { -readonly [K in keyof ShownGeometry]?: number } = {};
    for (const field of FIELDS) {
      const resolved = box[BOX_FIELD[field]];
      const stored = node.attrs[field];
      if (!Number.isFinite(resolved) || typeof stored !== 'number') continue;
      if (Math.abs(resolved - stored) < 0.01) continue;
      if (snappedOnly(field, stored, resolved)) continue;
      entry[field] = shown(resolved);
      const shift = SHIFT[field];
      if (shift) {
        const axis = field as 'x' | 'y';
        const offset =
          (node.parentId === null
            ? 0
            : contentOffset(doc, boxes, node.parentId, axis, memo)) -
          contentOffset(doc, boxes, id, axis, memo);
        if (Math.abs(offset) >= 0.0001) entry[shift] = canonicalNumber(offset);
      }
    }
    if (FIELDS.some((field) => entry[field] !== undefined))
      result.set(id, entry);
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
    if (!node) continue;
    const attrs = { ...node.attrs };
    for (const field of FIELDS)
      if (entry[field] !== undefined) attrs[field] = entry[field];
    nodes.set(id, { ...node, attrs });
  }
  return { ...doc, nodes };
}

/** Whether the write that made `candidate` stated `field` of node `id` itself. */
export type WroteField = (id: string, field: Field) => boolean;

/**
 * The reader's `candidate` with the geometry it was shown turned back into what `base` stores,
 * so text written from a read means what the reader meant:
 *
 * - a field the write states keeps the value written, in the stored space (a position under a
 *   `Group` is moved by as much as it was moved from where it was shown); only a field echoed
 *   as shown, while nothing that decides it changed, is no change: it gets `base`'s stored value
 *   back, so an unchanged read written back is no edit, a layout-flow position is never stored
 *   and a hug or fill size never becomes fixed;
 * - a field the write leaves out, when an attribute that decides it changed (`absolute`; for a
 *   size also `sizeW` / `sizeH`, `wSizing` / `hSizing`, `autoResize` and whether the node has a
 *   `layout`; for a position, and a hug / fill size, whether the parent has a `layout`), now
 *   states the node's place or size, so it takes the shown value: the element stays where, and
 *   as large as, it was seen. A text's shown size is rounded up to a whole pixel, so it does not
 *   wrap or clip once stored;
 * - any other field is left as it is.
 *
 * Only nodes held by both documents under the same parent are touched; a node moved elsewhere
 * keeps what the reader wrote, since its shown position was in another parent's space.
 */
export function restoreShownGeometry(
  base: CrystalDocument,
  candidate: CrystalDocument,
  geometry: ReadonlyMap<string, ShownGeometry>,
  wrote: WroteField,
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
      const shift = SHIFT[field];
      const toStored = (value: number) =>
        canonicalNumber(value + (shift ? (entry[shift] ?? 0) : 0));
      let next: number;
      if (wrote(id, field))
        next =
          !driven && canonicalNumber(written) === canonicalNumber(seen)
            ? stored
            : toStored(written);
      else if (!driven) next = written;
      else if (now.type === 'text' && !shift)
        // Up to a whole pixel: a stored size is whole, and a text narrower than it measures wraps.
        next = Math.ceil(seen - 0.005);
      else next = toStored(seen);
      if (next !== written) (attrs ??= { ...now.attrs })[field] = next;
    }
    if (attrs) (nodes ??= new Map(candidate.nodes)).set(id, { ...now, attrs });
  }
  return nodes ? { ...candidate, nodes } : candidate;
}
