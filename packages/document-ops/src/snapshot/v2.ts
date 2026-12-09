/**
 * `CDS2` — the binary snapshot encoding.
 *
 * What it optimizes, measured on the bench templates (see the server's
 * `scripts/measure-compact-document.ts`): property VALUES dominate a compact
 * document, and almost all of them repeat — the same layout config, path,
 * corner radius or paint on thousands of nodes, or objects that differ from
 * one another in a single field. So:
 *
 * - VALUES ARE HASH-CONSED. Every distinct JSON value — and every distinct
 *   sub-value inside one — is stored once in a value table and referenced by
 *   index. Objects reference an interned SHAPE (their ordered key list), so a
 *   fill that differs from 10 000 others only in `sys:index` costs the shape
 *   ref plus one new string. Decoding builds each distinct value once: equal
 *   values in the decoded state are the SAME (readonly) object.
 * - ROWS FOLLOW TEMPLATES. Entities of a kind with the same key sequence form a
 *   group (a key used by one entity only is an INLINE slot of it); a TEMPLATE
 *   is a group plus which positions hold the group's most used value there.
 *   modern-100k's 100 000 nodes use 15 key sequences, so a row is its id, a
 *   template ref, the inline keys, and refs for the values that differ from the
 *   template. The cell itself — its presence, and in clocked mode its clock —
 *   is still stored, so this is NOT default omission in the model: absence and
 *   a default value stay distinguishable, and LWW is untouched.
 * - EVERYTHING IS VARINTS, frequency-ordered tables put the common keys,
 *   strings and values at the smallest indices, and all strings of a chunk are
 *   ONE front-coded UTF-8 blob decoded with a single `TextDecoder` call.
 * - PAGES ARE CHUNKS. Nodes are grouped by the page their placement chain
 *   reaches; each page is a self-contained chunk (own string, shape and value
 *   tables), and everything else — pages, Token Sets, tokens, themes, meta,
 *   and nodes that reach no page — is the BASE chunk. A client can decode the
 *   base and the active page and leave the rest as bytes (`openSnapshot`).
 *
 * Layout (all integers unsigned LEB128 unless noted):
 *
 *   "CDS2" | flags | headSeq
 *   | string block: property keys          (global, by frequency)
 *   | string block: page ids of chunks 1…n (chunk 0 is the base)
 *   | chunk byte length × (n + 1)
 *   | chunk 0 | chunk 1 | … | chunk n
 *
 *   chunk  = string block
 *          | shapeCount | (keyCount | stringRef×keyCount)…
 *          | valueCount | value…            (children before parents)
 *          | templateCount | (positionCount | position…)…
 *          | runCount | (kind u8 | rowCount | row…)…
 *          | textRowCount | (idRef | updateCount | (byteLength [| seqBack | zigzag op])…)…
 *          | text bytes
 *   position = 0 (inline slot) | keyRef·2 + 1 (value in the row) | keyRef·2 + 2, valueRef (default)
 *   row    = idRef [| created] | templateRef
 *          | per position: [inline keyRef] [| valueRef + 1 unless default] [| seqBack | zigzag op]
 *   value  = tag u8 | payload — null, false, true, uint, negint, f64, string, array, object
 *
 * `flags & 1` is CLOCKED mode, which keeps everything a state holds: ABSENT
 * cells (value ref 0), every cell's and text update's clock, and uncreated
 * records — decoding yields exactly the encoded state's `canonicalCells`.
 * Without it (the default) the snapshot is the SETTLED live view, exactly as
 * CDS1 was: ABSENT cells and uncreated records dropped, every clock `(seq, -1)`.
 */
import { SYS_PLACEMENT } from '../keys';
import {
  CompactDocumentState,
  placementParentKind,
  readPlacement,
  type Cell,
  type Clock,
  type EntityRecord,
  type TextUpdate,
} from '../state';
import { ENTITY_KINDS, type JsonValue } from '../types';
import {
  ByteReader,
  ByteWriter,
  readStringBlock,
  writeStringBlock,
} from './bytes';
import { CompactSnapshotError } from './errors';

export const CDS2_MAGIC = [0x43, 0x44, 0x53, 0x32]; // "CDS2"
const FLAG_CLOCKED = 1;

const TAG_NULL = 0;
const TAG_FALSE = 1;
const TAG_TRUE = 2;
const TAG_UINT = 3;
const TAG_NEGINT = 4;
const TAG_F64 = 5;
const TAG_STRING = 6;
const TAG_ARRAY = 7;
const TAG_OBJECT = 8;

export interface EncodeSnapshotOptions {
  /**
   * Keep every clock, ABSENT cell and uncreated record (decodes to identical
   * `canonicalCells`). Off: the settled live view at `headSeq`.
   */
  readonly clocks?: boolean;
}

// ---------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------

/** Assigns each node the chunk of the page its placement chain reaches (0 = base). */
function chunkOfNodes(
  state: CompactDocumentState,
  pageChunk: ReadonlyMap<string, number>,
): Map<string, number> {
  const chunkOf = new Map<string, number>();
  const path: string[] = [];
  for (const id of state.entities.node.keys()) {
    if (chunkOf.has(id)) continue;
    path.length = 0;
    let current: string | null = id;
    let chunk = 0;
    const onPath = new Set<string>();
    while (current !== null) {
      const known = chunkOf.get(current);
      if (known !== undefined) {
        chunk = known;
        break;
      }
      if (onPath.has(current)) break; // a cycle: base
      onPath.add(current);
      path.push(current);
      const placement = readPlacement(
        state.get('node', current, SYS_PLACEMENT),
      );
      if (placement === null || placement.parentId === null) break;
      const parentKind = placementParentKind('node', placement);
      if (parentKind === 'page') {
        chunk = pageChunk.get(placement.parentId) ?? 0;
        break;
      }
      current = parentKind === 'node' ? placement.parentId : null;
    }
    for (const visited of path) chunkOf.set(visited, chunk);
  }
  return chunkOf;
}

interface ChunkInput {
  readonly records: EntityRecord[];
  readonly text: [string, readonly TextUpdate[]][];
}

/** Sort indices by descending count, stable on first appearance. */
function frequencyOrder(counts: readonly number[]): {
  order: number[];
  rank: Int32Array;
} {
  const order = Array.from({ length: counts.length }, (_, i) => i);
  order.sort((a, b) => counts[b]! - counts[a]! || a - b);
  const rank = new Int32Array(counts.length);
  for (let i = 0; i < order.length; i++) rank[order[i]!] = i;
  return { order, rank };
}

interface ShapeNode {
  id: number;
  readonly next: Map<string, ShapeNode>;
}

class ChunkEncoder {
  // Strings.
  private readonly stringId = new Map<string, number>();
  private readonly strings: string[] = [];
  private readonly stringCount: number[] = [];
  // Shapes (ordered object key lists), found through a trie of their keys.
  private readonly shapeRoot: ShapeNode = { id: -1, next: new Map() };
  private readonly shapes: number[][] = [];
  private readonly shapeCount: number[] = [];
  // Values (provisional ids).
  private readonly tags: number[] = [];
  /** number payload, string id, or child ids (array / object). */
  private readonly payloads: (number | number[])[] = [];
  private readonly valueShape: number[] = [];
  private readonly valueCount: number[] = [];
  private readonly byIdentity = new Map<object, number>();
  /** Composite values by a hash of (shape, children); a bucket holds the colliding ids. */
  private readonly byHash = new Map<number, number | number[]>();
  private readonly byNumber = new Map<number, number>();
  private negativeZero = -1;
  private readonly byString = new Map<string, number>();
  private readonly fixed = [-1, -1, -1]; // null, false, true
  private readonly stack: number[] = [];

  string(text: string): number {
    let id = this.stringId.get(text);
    if (id === undefined) {
      id = this.strings.push(text) - 1;
      this.stringCount.push(0);
      this.stringId.set(text, id);
    }
    this.stringCount[id]!++;
    return id;
  }

  private newValue(
    tag: number,
    payload: number | number[],
    shape = -1,
  ): number {
    this.tags.push(tag);
    this.payloads.push(payload);
    this.valueShape.push(shape);
    return this.valueCount.push(0) - 1;
  }

  /** The provisional id of `value`, counting one reference to it. */
  value(value: JsonValue): number {
    let id: number;
    if (typeof value === 'object' && value !== null) {
      // Memoized by identity at the CELL level only: a decoded state shares
      // its values, so most cells hit; nested objects are reached through
      // their (memoized) parents, and memoizing each would cost a map entry
      // per object of a freshly built state.
      const known = this.byIdentity.get(value);
      if (known !== undefined) id = known;
      else this.byIdentity.set(value, (id = this.intern(value)));
    } else id = this.intern(value);
    this.valueCount[id]!++;
    return id;
  }

  private intern(value: JsonValue): number {
    if (value === null) return this.fixedValue(0, TAG_NULL);
    switch (typeof value) {
      case 'boolean':
        return value
          ? this.fixedValue(2, TAG_TRUE)
          : this.fixedValue(1, TAG_FALSE);
      case 'number': {
        if (Object.is(value, -0)) {
          if (this.negativeZero === -1)
            this.negativeZero = this.newValue(TAG_F64, -0);
          return this.negativeZero;
        }
        let id = this.byNumber.get(value);
        if (id === undefined) {
          const tag = Number.isSafeInteger(value)
            ? value >= 0
              ? TAG_UINT
              : TAG_NEGINT
            : TAG_F64;
          id = this.newValue(tag, value);
          this.byNumber.set(value, id);
        }
        return id;
      }
      case 'string': {
        let id = this.byString.get(value);
        if (id === undefined) {
          id = this.newValue(TAG_STRING, this.string(value));
          this.byString.set(value, id);
        }
        return id;
      }
      default: {
        // Children go on a shared stack; a composite that already exists
        // allocates nothing.
        const stack = this.stack;
        const base = stack.length;
        if (Array.isArray(value)) {
          const array = value as readonly JsonValue[];
          for (let i = 0; i < array.length; i++)
            stack.push(this.intern(array[i]!));
          return this.composite(TAG_ARRAY, -1, base);
        }
        const object = value as { readonly [key: string]: JsonValue };
        let node = this.shapeRoot;
        const keys = Object.keys(object);
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i]!;
          let next = node.next.get(key);
          if (next === undefined)
            node.next.set(key, (next = { id: -1, next: new Map() }));
          node = next;
          stack.push(this.intern(object[key]!));
        }
        if (node.id === -1) {
          node.id = this.shapes.push(keys.map((key) => this.string(key))) - 1;
          this.shapeCount.push(0);
        }
        return this.composite(TAG_OBJECT, node.id, base);
      }
    }
  }

  /** The id of the array / object whose children are `stack[base…]`, interned structurally; pops them. */
  private composite(tag: number, shape: number, base: number): number {
    const stack = this.stack;
    const end = stack.length;
    let hash = (tag * 31 + shape) | 0;
    for (let i = base; i < end; i++)
      hash = (Math.imul(hash, 0x9e3779b1) + stack[i]!) | 0;
    const bucket = this.byHash.get(hash);
    if (bucket !== undefined) {
      if (typeof bucket === 'number') {
        if (this.sameComposite(bucket, tag, shape, base)) {
          stack.length = base;
          return bucket;
        }
      } else {
        for (const candidate of bucket) {
          if (this.sameComposite(candidate, tag, shape, base)) {
            stack.length = base;
            return candidate;
          }
        }
      }
    }
    const children = stack.slice(base);
    stack.length = base;
    const id = this.newValue(tag, children, shape);
    if (bucket === undefined) this.byHash.set(hash, id);
    else if (typeof bucket === 'number') this.byHash.set(hash, [bucket, id]);
    else bucket.push(id);
    if (tag === TAG_OBJECT) this.shapeCount[shape]!++;
    for (let i = 0; i < children.length; i++) this.valueCount[children[i]!]!++;
    return id;
  }

  private sameComposite(
    id: number,
    tag: number,
    shape: number,
    base: number,
  ): boolean {
    if (this.tags[id] !== tag || this.valueShape[id] !== shape) return false;
    const other = this.payloads[id] as number[];
    const stack = this.stack;
    if (other.length !== stack.length - base) return false;
    for (let i = 0; i < other.length; i++)
      if (other[i] !== stack[base + i]) return false;
    return true;
  }

  private fixedValue(slot: number, tag: number): number {
    if (this.fixed[slot] === -1) this.fixed[slot] = this.newValue(tag, 0);
    return this.fixed[slot]!;
  }

  /** Writes the tables; returns the final index of each provisional string and value id. */
  writeTables(out: ByteWriter): {
    stringRank: Int32Array;
    valueRank: Int32Array;
  } {
    const { order: stringOrder, rank: stringRank } = frequencyOrder(
      this.stringCount,
    );
    writeStringBlock(
      out,
      stringOrder.map((id) => this.strings[id]!),
    );

    const { order: shapeOrder, rank: shapeRank } = frequencyOrder(
      this.shapeCount,
    );
    out.varint(shapeOrder.length);
    for (const id of shapeOrder) {
      const keys = this.shapes[id]!;
      out.varint(keys.length);
      for (const key of keys) out.varint(stringRank[key]!);
    }

    // Frequency order, then children before parents (each emitted on first need).
    const { order: byFrequency } = frequencyOrder(this.valueCount);
    const valueRank = new Int32Array(this.tags.length).fill(-1);
    const emitted: number[] = [];
    const emit = (id: number): void => {
      if (valueRank[id] !== -1) return;
      const tag = this.tags[id]!;
      if (tag === TAG_ARRAY || tag === TAG_OBJECT)
        for (const child of this.payloads[id] as number[]) emit(child);
      valueRank[id] = emitted.push(id) - 1;
    };
    for (const id of byFrequency) emit(id);
    out.varint(emitted.length);
    for (const id of emitted) {
      const tag = this.tags[id]!;
      out.u8(tag);
      const payload = this.payloads[id]!;
      switch (tag) {
        case TAG_UINT:
          out.varint(payload as number);
          break;
        case TAG_NEGINT:
          out.varint(-(payload as number));
          break;
        case TAG_F64:
          out.f64(payload as number);
          break;
        case TAG_STRING:
          out.varint(stringRank[payload as number]!);
          break;
        case TAG_ARRAY:
          out.varint((payload as number[]).length);
          for (const child of payload as number[])
            out.varint(valueRank[child]!);
          break;
        case TAG_OBJECT:
          out.varint(shapeRank[this.valueShape[id]!]!);
          for (const child of payload as number[])
            out.varint(valueRank[child]!);
          break;
        default:
          break;
      }
    }
    return { stringRank, valueRank };
  }
}

/**
 * Interns a chunk and returns its writer. Keys get PROVISIONAL ids from the
 * snapshot-wide `keyIds` (counted into `keyUses`); the writer takes the final
 * frequency rank of each, known once every chunk has been prepared.
 */
function prepareChunk(
  input: ChunkInput,
  keyIds: Map<string, number>,
  keyUses: number[],
  clocked: boolean,
  headSeq: number,
): (keyRank: Int32Array) => Uint8Array {
  const encoder = new ChunkEncoder();

  // Pass 1: intern ids and values, flatten the cells, count key uses.
  const ids: number[] = [];
  /** Per cell: keyRef, value id (-1 = ABSENT), seq, op. */
  const cells: number[] = [];
  const cellStart: number[] = [];
  /** Uses of each provisional key id in THIS chunk. */
  const chunkKeyUses: number[] = [];
  const visit = (cell: Cell, key: string): void => {
    if (cell.value === undefined && !clocked) return;
    let keyRef = keyIds.get(key);
    if (keyRef === undefined) {
      keyRef = keyUses.push(0) - 1;
      keyIds.set(key, keyRef);
    }
    keyUses[keyRef]!++;
    chunkKeyUses[keyRef] = (chunkKeyUses[keyRef] ?? 0) + 1;
    cells.push(
      keyRef,
      cell.value === undefined ? -1 : encoder.value(cell.value),
      cell.seq,
      cell.op,
    );
  };
  for (const record of input.records) {
    ids.push(encoder.string(record.id));
    cellStart.push(cells.length);
    record.props.forEach(visit);
  }
  cellStart.push(cells.length);
  const textIds = input.text.map(([id]) => encoder.string(id));

  // Pass 2: group rows by their key sequence (a key used once in the chunk is
  // an INLINE slot, -1), and pick each position's most used value.
  const groupOf = new Map<string, number>();
  const groupPositions: number[][] = [];
  const groupUses: Map<number, number>[][] = [];
  const rowGroup: number[] = [];
  for (let r = 0; r < input.records.length; r++) {
    const record = input.records[r]!;
    const positions: number[] = [];
    for (let at = cellStart[r]!; at < cellStart[r + 1]!; at += 4) {
      positions.push(chunkKeyUses[cells[at]!]! > 1 ? cells[at]! : -1);
    }
    const signature = `${ENTITY_KINDS.indexOf(record.kind)}:${positions.join(',')}`;
    let group = groupOf.get(signature);
    if (group === undefined) {
      group = groupPositions.push(positions) - 1;
      groupUses.push(positions.map(() => new Map()));
      groupOf.set(signature, group);
    }
    rowGroup.push(group);
    const uses = groupUses[group]!;
    let p = 0;
    for (let at = cellStart[r]!; at < cellStart[r + 1]!; at += 4, p++) {
      const valueId = cells[at + 1]!;
      if (positions[p] === -1 || valueId === -1) continue;
      uses[p]!.set(valueId, (uses[p]!.get(valueId) ?? 0) + 1);
    }
  }
  const groupDefaults = groupUses.map((positions) =>
    positions.map((uses) => {
      let best = -1;
      let bestCount = 1;
      for (const [valueId, count] of uses) {
        if (count > bestCount) {
          best = valueId;
          bestCount = count;
        }
      }
      return best;
    }),
  );

  // A TEMPLATE is a group plus which of its positions hold the default.
  const templateOf = new Map<string, number>();
  const templates: { group: number; usesDefault: boolean[] }[] = [];
  const templateCount: number[] = [];
  const rowTemplate: number[] = [];
  for (let r = 0; r < input.records.length; r++) {
    const group = rowGroup[r]!;
    const defaults = groupDefaults[group]!;
    const usesDefault: boolean[] = [];
    let p = 0;
    for (let at = cellStart[r]!; at < cellStart[r + 1]!; at += 4, p++) {
      usesDefault.push(defaults[p] !== -1 && cells[at + 1] === defaults[p]);
    }
    const signature = `${group}:${usesDefault.map((flag) => (flag ? 1 : 0)).join('')}`;
    let template = templateOf.get(signature);
    if (template === undefined) {
      template = templates.push({ group, usesDefault }) - 1;
      templateCount.push(0);
      templateOf.set(signature, template);
    }
    templateCount[template]!++;
    rowTemplate.push(template);
  }

  return (keyRank) => {
    const out = new ByteWriter();
    const { stringRank, valueRank } = encoder.writeTables(out);

    const { order: templateOrder, rank: templateRank } =
      frequencyOrder(templateCount);
    out.varint(templateOrder.length);
    for (const id of templateOrder) {
      const { group, usesDefault } = templates[id]!;
      const positions = groupPositions[group]!;
      out.varint(positions.length);
      positions.forEach((keyRef, p) => {
        if (keyRef === -1) out.varint(0);
        else if (usesDefault[p]) {
          out.varint(keyRank[keyRef]! * 2 + 2);
          out.varint(valueRank[groupDefaults[group]![p]!]!);
        } else out.varint(keyRank[keyRef]! * 2 + 1);
      });
    }

    // Runs of consecutive records of one kind.
    const runs: [number, number][] = [];
    for (let i = 0; i < input.records.length; ) {
      const kind = input.records[i]!.kind;
      let j = i;
      while (j < input.records.length && input.records[j]!.kind === kind) j++;
      runs.push([i, j]);
      i = j;
    }
    out.varint(runs.length);
    for (const [start, end] of runs) {
      out.u8(ENTITY_KINDS.indexOf(input.records[start]!.kind));
      out.varint(end - start);
      for (let r = start; r < end; r++) {
        const record = input.records[r]!;
        out.varint(stringRank[ids[r]!]!);
        if (clocked) {
          if (record.created === null) out.u8(0);
          else {
            out.u8(1);
            out.zigzag(headSeq - record.created.seq);
            out.zigzag(record.created.op);
          }
        }
        const template = templates[rowTemplate[r]!]!;
        const positions = groupPositions[template.group]!;
        out.varint(templateRank[rowTemplate[r]!]!);
        let p = 0;
        for (let at = cellStart[r]!; at < cellStart[r + 1]!; at += 4, p++) {
          const valueId = cells[at + 1]!;
          if (positions[p] === -1) out.varint(keyRank[cells[at]!]!);
          if (!template.usesDefault[p])
            out.varint(valueId === -1 ? 0 : valueRank[valueId]! + 1);
          if (clocked) {
            out.zigzag(headSeq - cells[at + 2]!);
            out.zigzag(cells[at + 3]!);
          }
        }
      }
    }

    out.varint(input.text.length);
    input.text.forEach(([, updates], i) => {
      out.varint(stringRank[textIds[i]!]!);
      out.varint(updates.length);
      for (const update of updates) {
        out.varint(update.bytes.byteLength);
        if (clocked) {
          out.zigzag(headSeq - update.seq);
          out.zigzag(update.op);
        }
      }
    });
    for (const [, updates] of input.text)
      for (const update of updates) out.raw(update.bytes);
    return out.finish();
  };
}

export function encodeSnapshotV2(
  state: CompactDocumentState,
  options: EncodeSnapshotOptions = {},
): Uint8Array {
  const clocked = options.clocks === true;
  const included = (record: EntityRecord) => clocked || record.created !== null;

  const pageIds = [...state.ids('page')];
  const pageChunk = new Map(pageIds.map((id, i) => [id, i + 1] as const));
  const nodeChunk = chunkOfNodes(state, pageChunk);
  const chunks: ChunkInput[] = Array.from(
    { length: pageIds.length + 1 },
    () => ({ records: [], text: [] }),
  );

  for (const kind of ENTITY_KINDS) {
    for (const record of state.entities[kind].values()) {
      if (included(record))
        chunks[
          kind === 'node' ? (nodeChunk.get(record.id) ?? 0) : 0
        ]!.records.push(record);
    }
  }
  for (const [id, updates] of state.text) {
    if (updates.length === 0) continue;
    const owner = state.entities.node.get(id);
    const chunk = owner && included(owner) ? (nodeChunk.get(id) ?? 0) : 0;
    chunks[chunk]!.text.push([id, updates]);
  }

  // Page chunks without a single node or text body are left out of the directory.
  const used = chunks.map(
    (chunk, i) => i === 0 || chunk.records.length > 0 || chunk.text.length > 0,
  );
  // Keys are counted in CHUNK order, so the key table is a function of the
  // chunks' contents alone and re-encoding a decoded snapshot reproduces its bytes.
  const keyIds = new Map<string, number>();
  const keyUses: number[] = [];
  const writers = chunks.flatMap((chunk, i) =>
    used[i]
      ? [prepareChunk(chunk, keyIds, keyUses, clocked, state.headSeq)]
      : [],
  );
  const { order: keyOrder, rank: keyRank } = frequencyOrder(keyUses);
  const keys = [...keyIds.keys()];
  const encoded = writers.map((write) => write(keyRank));

  const out = new ByteWriter();
  out.raw(Uint8Array.from(CDS2_MAGIC));
  out.varint(clocked ? FLAG_CLOCKED : 0);
  out.varint(state.headSeq);
  writeStringBlock(
    out,
    keyOrder.map((index) => keys[index]!),
  );
  writeStringBlock(
    out,
    pageIds.filter((_, i) => used[i + 1]),
  );
  for (const chunk of encoded) out.varint(chunk.byteLength);
  for (const chunk of encoded) out.raw(chunk);
  return out.finish();
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

interface Directory {
  readonly clocked: boolean;
  readonly headSeq: number;
  readonly keys: readonly string[];
  readonly pageIds: readonly string[];
  /** Byte ranges of chunk 0 (base) … n. */
  readonly ranges: readonly (readonly [number, number])[];
}

function readDirectory(bytes: Uint8Array): Directory {
  const reader = new ByteReader(bytes, CDS2_MAGIC.length);
  const flags = reader.varint();
  if ((flags & ~FLAG_CLOCKED) !== 0) reader.fail(`unknown flags ${flags}`);
  const headSeq = reader.varint();
  const keys = readStringBlock(reader, bytes.byteLength);
  const pageIds = readStringBlock(reader, bytes.byteLength);
  const lengths: number[] = [];
  for (let i = 0; i <= pageIds.length; i++) lengths.push(reader.varint());
  const ranges: [number, number][] = [];
  let at = reader.at;
  for (const length of lengths) {
    if (length > bytes.byteLength - at) reader.fail('chunk length');
    ranges.push([at, at + length]);
    at += length;
  }
  if (at !== bytes.byteLength) reader.fail('trailing bytes');
  if (new Set(pageIds).size !== pageIds.length)
    reader.fail('duplicate page chunk');
  return {
    clocked: (flags & FLAG_CLOCKED) !== 0,
    headSeq,
    keys,
    pageIds,
    ranges,
  };
}

/** Reads the value ref of a child of value `v`: only earlier values may be children. */
function childRef(reader: ByteReader, v: number): number {
  const ref = reader.varint();
  if (ref >= v) reader.fail('value ref');
  return ref;
}

function decodeChunk(
  state: CompactDocumentState,
  bytes: Uint8Array,
  range: readonly [number, number],
  dir: Directory,
): void {
  const reader = new ByteReader(bytes, range[0], range[1]);
  const limit = range[1] - range[0];
  readChunkRows(reader, limit, dir, readStringBlock(reader, limit), state);
}

/** A row-index read follows the same CDS2 layout, skipping materialized values, cells and text. */
function readChunkRows(
  reader: ByteReader,
  limit: number,
  dir: Directory,
  strings: readonly string[],
  target: CompactDocumentState | Set<string>,
): void {
  const state = target instanceof Set ? undefined : target;
  const { clocked, headSeq, keys } = dir;
  const keyCount = keys.length;
  const stringCount = strings.length;

  const shapeCount = reader.varint();
  if (shapeCount > limit) reader.fail('shape count');
  const shapes: string[][] = new Array(shapeCount);
  const shapeHasProto: boolean[] = new Array(shapeCount);
  for (let s = 0; s < shapeCount; s++) {
    const n = reader.varint();
    if (n > limit) reader.fail('shape length');
    const shape = new Array<string>(n);
    for (let k = 0; k < n; k++) {
      const ref = reader.varint();
      if (ref >= stringCount) reader.fail('string ref');
      shape[k] = strings[ref]!;
    }
    if (new Set(shape).size !== n) reader.fail('duplicate shape key');
    shapes[s] = shape;
    shapeHasProto[s] = shape.includes('__proto__');
  }

  const valueCount = reader.varint();
  if (valueCount > limit) reader.fail('value count');
  const values: JsonValue[] = state ? new Array(valueCount) : [];
  for (let v = 0; v < valueCount; v++) {
    const tag = reader.u8();
    let value: JsonValue;
    switch (tag) {
      case TAG_NULL:
        value = null;
        break;
      case TAG_FALSE:
        value = false;
        break;
      case TAG_TRUE:
        value = true;
        break;
      case TAG_UINT:
        value = reader.varint();
        break;
      case TAG_NEGINT: {
        const magnitude = reader.varint();
        if (magnitude === 0) reader.fail('negative zero integer');
        value = -magnitude;
        break;
      }
      case TAG_F64:
        value = reader.f64();
        break;
      case TAG_STRING: {
        const ref = reader.varint();
        if (ref >= stringCount) reader.fail('string ref');
        value = strings[ref]!;
        break;
      }
      case TAG_ARRAY: {
        const n = reader.varint();
        if (n > limit) reader.fail('array length');
        if (!state) {
          for (let i = 0; i < n; i++) childRef(reader, v);
          continue;
        }
        const array = new Array<JsonValue>(n);
        for (let i = 0; i < n; i++) array[i] = values[childRef(reader, v)]!;
        value = array;
        break;
      }
      case TAG_OBJECT: {
        const s = reader.varint();
        if (s >= shapeCount) reader.fail('shape ref');
        const shape = shapes[s]!;
        if (!state) {
          for (let i = 0; i < shape.length; i++) childRef(reader, v);
          continue;
        }
        const object: Record<string, JsonValue> = {};
        if (shapeHasProto[s]) {
          for (const key of shape) {
            Object.defineProperty(object, key, {
              value: values[childRef(reader, v)],
              enumerable: true,
              writable: true,
              configurable: true,
            });
          }
        } else {
          for (let i = 0; i < shape.length; i++)
            object[shape[i]!] = values[childRef(reader, v)]!;
        }
        value = object;
        break;
      }
      default:
        reader.fail(`value tag ${tag}`);
    }
    if (state) values[v] = value;
  }

  // A settled snapshot's cells are all at (headSeq, -1), so one cell per
  // distinct value serves every property that holds it.
  const settledCells: (Cell | undefined)[] =
    clocked || !state ? [] : new Array(valueCount);
  const settledCell = (ref: number): Cell =>
    (settledCells[ref] ??= { value: values[ref]!, seq: headSeq, op: -1 });

  // Templates: per position, a fixed key (with or without a default value) or an inline slot.
  const templateCount = reader.varint();
  if (templateCount > limit) reader.fail('template count');
  /** Per template: key per position (null = inline), and the default value ref per position (-1 = none). */
  const templateKeys: (string | null)[][] = new Array(templateCount);
  const templateDefaults: Int32Array[] = new Array(templateCount);
  for (let t = 0; t < templateCount; t++) {
    const n = reader.varint();
    if (n > keyCount + limit) reader.fail('template length');
    const tkeys = new Array<string | null>(n);
    const tdefaults = new Int32Array(n).fill(-1);
    for (let p = 0; p < n; p++) {
      const entry = reader.varint();
      if (entry === 0) {
        tkeys[p] = null;
        continue;
      }
      const keyRef = (entry - 1) >>> 1;
      if (keyRef >= keyCount) reader.fail('key ref');
      tkeys[p] = keys[keyRef]!;
      if (((entry - 1) & 1) === 1) {
        const valueRef = reader.varint();
        if (valueRef >= valueCount) reader.fail('value ref');
        tdefaults[p] = valueRef;
      }
    }
    templateKeys[t] = tkeys;
    templateDefaults[t] = tdefaults;
  }

  // Template defaults occupy no row value. An inline key and each clock occupy varints.
  const rowWidths = state
    ? undefined
    : templateKeys.map((keys, t) =>
        keys.reduce(
          (width, key, i) =>
            width +
            Number(key === null) +
            Number(templateDefaults[t]![i] === -1),
          clocked ? keys.length * 2 : 0,
        ),
      );
  const snapshotClock: Clock = { seq: headSeq, op: -1 };
  const runCount = reader.varint();
  if (runCount > limit) reader.fail('run count');
  for (let run = 0; run < runCount; run++) {
    const kindIndex = reader.u8();
    if (kindIndex >= ENTITY_KINDS.length) reader.fail('kind');
    const kind = ENTITY_KINDS[kindIndex]!;
    const byId = state?.entities[kind];
    const rowCount = reader.varint();
    if (rowCount > limit) reader.fail('row count');
    for (let row = 0; row < rowCount; row++) {
      const idRef = reader.varint();
      if (idRef >= stringCount) reader.fail('string ref');
      const id = strings[idRef]!;
      if (byId?.has(id)) reader.fail('duplicate entity');
      let created: Clock | null = snapshotClock;
      if (clocked) {
        const flag = reader.u8();
        if (flag === 0) created = null;
        else if (flag === 1) {
          const seq = headSeq - reader.zigzag();
          const op = reader.zigzag();
          if (state) created = { seq, op };
        } else reader.fail('created flag');
      }
      const template = reader.varint();
      if (template >= templateCount) reader.fail('template ref');
      if (rowWidths && target instanceof Set) {
        if (kind === 'node') target.add(id);
        for (let i = 0; i < rowWidths[template]!; i++) reader.varint();
        continue;
      }
      const tkeys = templateKeys[template]!;
      const tdefaults = templateDefaults[template]!;
      const props = new Map<string, Cell>();
      for (let p = 0; p < tkeys.length; p++) {
        let key = tkeys[p]!;
        if (key === null) {
          const keyRef = reader.varint();
          if (keyRef >= keyCount) reader.fail('key ref');
          key = keys[keyRef]!;
        }
        let valueRef = tdefaults[p]!;
        if (valueRef === -1) {
          valueRef = reader.varint() - 1;
          if (valueRef >= valueCount) reader.fail('value ref');
          if (valueRef === -1 && !clocked)
            reader.fail('absent cell in a settled snapshot');
        }
        if (clocked) {
          props.set(key, {
            value: valueRef === -1 ? undefined : values[valueRef],
            seq: headSeq - reader.zigzag(),
            op: reader.zigzag(),
          });
        } else {
          props.set(key, settledCell(valueRef));
        }
      }
      if (props.size !== tkeys.length) reader.fail('duplicate cell');
      byId!.set(id, { kind, id, created, props });
    }
  }

  if (!state) return;
  const textRows = reader.varint();
  if (textRows > limit) reader.fail('text row count');
  const rows: [string, number[], Clock[] | null][] = [];
  let textBytes = 0;
  for (let t = 0; t < textRows; t++) {
    const idRef = reader.varint();
    if (idRef >= stringCount) reader.fail('string ref');
    const count = reader.varint();
    if (count === 0 || count > limit) reader.fail('text update count');
    const lengths: number[] = new Array(count);
    const clocks: Clock[] | null = clocked ? new Array(count) : null;
    for (let u = 0; u < count; u++) {
      const length = reader.varint();
      lengths[u] = length;
      textBytes += length;
      if (clocks)
        clocks[u] = { seq: headSeq - reader.zigzag(), op: reader.zigzag() };
    }
    rows.push([strings[idRef]!, lengths, clocks]);
  }
  if (textBytes !== reader.end - reader.at) reader.fail('text body length');
  // ONE copy of the chunk's text bodies, viewed per update: the snapshot
  // buffer itself is not pinned, and a page is not one allocation per body.
  const region = reader.bytes.slice(reader.at, reader.end);
  let at = 0;
  for (const [id, lengths, clocks] of rows) {
    if (state.text.has(id)) reader.fail('duplicate text row');
    if (clocks) {
      for (let u = 0; u < lengths.length; u++) {
        state.mergeText(id, region.subarray(at, at + lengths[u]!), clocks[u]!);
        at += lengths[u]!;
      }
      if (state.text.get(id)!.length !== lengths.length)
        reader.fail('duplicate text clock');
    } else {
      const count = lengths.length;
      const updates = new Array<TextUpdate>(count);
      for (let u = 0; u < count; u++) {
        updates[u] = {
          seq: headSeq,
          op: u - count,
          bytes: region.subarray(at, at + lengths[u]!),
        };
        at += lengths[u]!;
      }
      state.text.set(id, updates);
    }
  }
}

/**
 * A snapshot opened for LAZY decoding: the base chunk (pages, Token Sets,
 * tokens, themes, meta, and nodes that reach no page) is decoded at open; each
 * page's nodes and text bodies stay bytes until `loadPage`.
 *
 * A state with pages left unloaded is a PARTIAL view: reads, and `applyOps`
 * validation, see only the loaded pages. Load every page an op touches —
 * placements reach across pages — before applying it.
 */
export interface SnapshotReader {
  readonly headSeq: number;
  /** The state, holding the base and every page loaded so far. */
  readonly state: CompactDocumentState;
  /** Pages that have nodes or text bodies in the snapshot, in page order. */
  readonly pageIds: readonly string[];
  isLoaded(pageId: string): boolean;
  /** Probe node row ownership in one cold chunk without loading its properties or text. */
  createPageNodeLookup(pageId: string): (nodeId: string) => boolean;
  /** Decode one page's chunk into `state`. Idempotent; an unknown page is a no-op. */
  loadPage(pageId: string): void;
  /** Decode every remaining page. */
  loadAll(): CompactDocumentState;
}

export function openSnapshotV2(bytes: Uint8Array): SnapshotReader {
  const dir = readDirectory(bytes);
  const state = new CompactDocumentState();
  state.headSeq = dir.headSeq;
  decodeChunk(state, bytes, dir.ranges[0]!, dir);
  const chunkOf = new Map(dir.pageIds.map((id, i) => [id, i + 1] as const));
  const loaded = new Set<string>();
  const loadPage = (pageId: string) => {
    const chunk = chunkOf.get(pageId);
    if (chunk === undefined || loaded.has(pageId)) return;
    loaded.add(pageId);
    decodeChunk(state, bytes, dir.ranges[chunk]!, dir);
  };
  return {
    headSeq: dir.headSeq,
    state,
    pageIds: dir.pageIds,
    isLoaded: (pageId) => loaded.has(pageId) || !chunkOf.has(pageId),
    createPageNodeLookup(pageId) {
      const chunk = chunkOf.get(pageId);
      if (chunk === undefined) return () => false;
      const [start, end] = dir.ranges[chunk]!;
      const reader = new ByteReader(bytes, start, end);
      let strings: string[] | undefined = readStringBlock(reader, end - start);
      let candidates = new Set(strings);
      return (id) => {
        if (!candidates.has(id)) return false;
        if (strings) {
          // References and row IDs share the string table. Only a possible hit
          // pays to read the row headers; retain only the exact IDs afterwards.
          const owned = new Set<string>();
          readChunkRows(reader, end - start, dir, strings, owned);
          strings = undefined;
          candidates = owned;
        }
        return candidates.has(id);
      };
    },
    loadPage,
    loadAll() {
      for (const pageId of dir.pageIds) loadPage(pageId);
      return state;
    },
  };
}

export { CompactSnapshotError };
