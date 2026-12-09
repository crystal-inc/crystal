import { fc } from '@fast-check/vitest';
import {
  CompactDocumentState,
  ENTITY_KINDS,
  type EntityKind,
  type JsonValue,
} from '../../src';

/**
 * States built cell by cell — NOT through `applyOps` — so the codec meets what
 * a state can hold rather than what validation lets in: arbitrary clocks
 * (including ones newer than `headSeq`), ABSENT cells, uncreated records,
 * text bodies of any node, nodes under pages, under nodes, in cycles and
 * under pages that do not exist, and JSON values with every awkward corner:
 * `-0`, floats, large integers, lone surrogates, `__proto__` keys, nesting.
 */

const awkwardString = fc.oneof(
  fc.constantFrom(
    '',
    'a',
    'modern-board-1',
    'modern-board-12',
    '\uD800',
    'x\uDC00y',
    '😀',
    'é',
    '__proto__',
  ),
  fc.string({ maxLength: 6 }),
  fc.string({ unit: 'binary', maxLength: 4 }),
);

const number = fc.oneof(
  fc.integer({ min: -3, max: 3 }),
  fc.constantFrom(
    -0,
    0.5,
    -1.25,
    2 ** 31,
    2 ** 53 - 1,
    -(2 ** 53) + 1,
    2 ** 60,
    1e-300,
    Number.MAX_VALUE,
  ),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
);

const leaf: fc.Arbitrary<JsonValue> = fc.oneof(
  fc.constant(null),
  fc.boolean(),
  number,
  awkwardString,
);

/** Values drawn from a small pool, so identical values recur and get interned. */
const value: fc.Arbitrary<JsonValue> = fc.letrec<{ value: JsonValue }>(
  (tie) => ({
    value: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      leaf,
      fc.array(tie('value'), { maxLength: 3 }),
      fc.dictionary(
        fc.constantFrom('r', 'g', 'b', '__proto__', '1', 'sys:index', '\uD800'),
        tie('value'),
        {
          maxKeys: 3,
        },
      ),
    ),
  }),
).value;

const pooledValue = fc
  .array(value, { minLength: 1, maxLength: 6 })
  .chain((pool) => fc.constantFrom(...pool));

const PAGES = ['p0', 'p1', 'p2'];
const NODES = ['n0', 'n1', 'n2', 'n3', 'n4', 'n5'];
const KEYS = [
  'sys:type',
  'transform:x',
  'fills:item:a',
  'fills:item:b',
  'layoutChild',
  '__proto__',
  'k\uD800',
];

const clock = fc.record({
  seq: fc.integer({ min: 0, max: 12 }),
  op: fc.integer({ min: -3, max: 5 }),
});

const placement = fc.oneof(
  fc.record({ parentId: fc.constantFrom(...NODES), index: awkwardString }),
  fc.record({
    parentId: fc.constantFrom(...PAGES, 'missing-page'),
    parentKind: fc.constant('page'),
    index: awkwardString,
  }),
  fc.record({ parentId: fc.constant(null), index: fc.constant('a0') }),
  fc.constant('not a placement'),
);

interface CellSpec {
  readonly key: string;
  readonly value: JsonValue | undefined;
  readonly seq: number;
  readonly op: number;
}

interface RecordSpec {
  readonly kind: EntityKind;
  readonly id: string;
  readonly created: { seq: number; op: number } | null;
  readonly cells: readonly CellSpec[];
}

const cell = fc.record({
  key: fc.constantFrom(...KEYS),
  value: fc.option(pooledValue, { nil: undefined, freq: 5 }),
  seq: clock.map((c) => c.seq),
  op: clock.map((c) => c.op),
});

const nodeRecord = fc.record({
  kind: fc.constant<EntityKind>('node'),
  id: fc.constantFrom(...NODES),
  created: fc.option(clock, { nil: null, freq: 8 }),
  cells: fc.array(cell, { maxLength: 6 }),
  placement: fc.option(placement, { nil: undefined, freq: 6 }),
});

const otherRecord = fc.record({
  kind: fc.constantFrom<EntityKind>(
    ...ENTITY_KINDS.filter((kind) => kind !== 'node'),
  ),
  id: fc.constantFrom(...PAGES, 's0', 'meta'),
  created: fc.option(clock, { nil: null, freq: 8 }),
  cells: fc.array(cell, { maxLength: 4 }),
  placement: fc.constant(undefined),
});

export const arbitraryState = fc
  .record({
    headSeq: fc.integer({ min: 0, max: 10 }),
    records: fc.array(fc.oneof(nodeRecord, otherRecord), { maxLength: 14 }),
    text: fc.array(
      fc.record({
        id: fc.constantFrom(...NODES, 'orphan'),
        bytes: fc.uint8Array({ maxLength: 5 }),
        clock,
      }),
      { maxLength: 6 },
    ),
  })
  .map(({ headSeq, records, text }) => {
    const state = new CompactDocumentState();
    state.headSeq = headSeq;
    for (const spec of records as (RecordSpec & { placement?: unknown })[]) {
      const record = spec.created
        ? state.mergeCreate(spec.kind, spec.id, spec.created)
        : state.record(spec.kind, spec.id);
      if (spec.placement !== undefined)
        state.mergeSet(record, 'sys:placement', spec.placement as JsonValue, {
          seq: 1,
          op: 0,
        });
      for (const c of spec.cells)
        state.mergeSet(record, c.key, c.value, { seq: c.seq, op: c.op });
    }
    for (const t of text) state.mergeText(t.id, t.bytes, t.clock);
    return state;
  });
