import { fc } from '@fast-check/vitest';
import {
  encodeBase64,
  type DocumentOp,
  type EntityKind,
  type JsonValue,
} from '../../src';

/**
 * Batches over a small id space, so ops collide often: creates on taken ids,
 * placements that would cycle, writes into deleted subtrees. Ids carry their
 * kind, so a generated `create` agrees with the ops that address it.
 */
const PAGES = ['p0', 'p1'];
const NODES = ['n0', 'n1', 'n2', 'n3', 'n4'];
const SETS = ['s0', 's1'];
const TOKENS = ['k0', 'k1'];
const PROGRAMS = ['g0', 'g1'];
const ALL = [...PAGES, ...NODES, ...SETS, ...TOKENS, ...PROGRAMS];

const index = fc.constantFrom('a0', 'a1', 'b0', 'Zz');
const value: fc.Arbitrary<JsonValue> = fc.oneof(
  fc.integer({ min: -5, max: 5 }),
  fc.constantFrom('red', 'blue'),
  fc.boolean(),
  fc.constant(null),
  fc.record({ r: fc.integer({ min: 0, max: 3 }) }),
);
const key = fc.constantFrom('transform:x', 'sys:name', 'fills:item:a', 'path');

const kindOf = (id: string): EntityKind =>
  id.startsWith('p')
    ? 'page'
    : id.startsWith('n')
      ? 'node'
      : id.startsWith('s')
        ? 'tokenSet'
        : id.startsWith('g')
          ? 'program'
          : 'token';

const nodePlacement = fc.oneof(
  fc.record({ parentId: fc.constantFrom(...NODES), index }),
  fc.record({
    parentId: fc.constantFrom(...PAGES),
    parentKind: fc.constant('page' as const),
    index,
  }),
);
const pagePlacement = fc.record({ parentId: fc.constant(null), index });

const create: fc.Arbitrary<DocumentOp> = fc
  .constantFrom('n2', 'n3', 'n4', 'k1', 'p1', 'g1')
  .chain((id) => {
    const kind = kindOf(id);
    const props: fc.Arbitrary<Record<string, JsonValue>> =
      kind === 'node'
        ? fc.record({
            'sys:type': fc.constantFrom('frame', 'text'),
            'sys:placement': nodePlacement,
            'transform:x': value,
          })
        : kind === 'page'
          ? fc.record({
              'sys:placement': pagePlacement,
              'sys:name': fc.constantFrom('A', 'B'),
            })
          : kind === 'token'
            ? fc.record({
                setId: fc.constantFrom(...SETS),
                path: fc.constantFrom('a', 'b'),
              })
            : kind === 'program'
              ? fc.record({
                  name: fc.constantFrom('Glow', 'Blur'),
                  role: fc.constantFrom('effect', 'fill'),
                  source: fc.constantFrom('a', 'b'),
                })
              : fc.record({ 'sys:name': fc.constantFrom('Base', 'Dark') });
    return props.map((p) => ({ op: 'create' as const, id, kind, props: p }));
  });

const withKind = <T extends { id: string }>(op: T) => ({
  ...op,
  kind: kindOf(op.id),
});

const set: fc.Arbitrary<DocumentOp> = fc.oneof(
  fc
    .record({
      op: fc.constant('set' as const),
      id: fc.constantFrom(...ALL),
      key,
      value,
    })
    .map(withKind),
  fc
    .record({
      op: fc.constant('set' as const),
      id: fc.constantFrom(...ALL),
      key,
      absent: fc.constant(true as const),
    })
    .map(withKind),
  fc
    .record({
      op: fc.constant('set' as const),
      id: fc.constantFrom(...NODES),
      key: fc.constant('sys:placement'),
      value: nodePlacement,
    })
    .map(withKind),
  fc
    .record({
      op: fc.constant('set' as const),
      id: fc.constantFrom(...TOKENS),
      key: fc.constant('setId'),
      value: fc.constantFrom(...SETS),
    })
    .map(withKind),
  fc
    .record({
      op: fc.constant('set' as const),
      id: fc.constantFrom(...ALL),
      key: fc.constant('sys:tombstone'),
      absent: fc.constant(true as const),
    })
    .map(withKind),
);

const tombstone: fc.Arbitrary<DocumentOp> = fc
  .record({
    op: fc.constant('tombstone' as const),
    id: fc.constantFrom(...ALL),
  })
  .map(withKind);

const text: fc.Arbitrary<DocumentOp> = fc.record({
  op: fc.constant('text' as const),
  id: fc.constantFrom(...NODES),
  update: fc.uint8Array({ minLength: 1, maxLength: 4 }).map(encodeBase64),
});

const op = fc.oneof(
  { weight: 2, arbitrary: create },
  { weight: 5, arbitrary: set },
  { weight: 1, arbitrary: tombstone },
  { weight: 1, arbitrary: text },
);

/** Pages, Sets and a couple of nodes exist from the start, so most later ops can land. */
const PRELUDE: DocumentOp[] = [
  {
    op: 'create',
    id: 'p0',
    kind: 'page',
    props: { 'sys:placement': { parentId: null, index: 'a0' } },
  },
  {
    op: 'create',
    id: 'p1',
    kind: 'page',
    props: { 'sys:placement': { parentId: null, index: 'a1' } },
  },
  { op: 'create', id: 's0', kind: 'tokenSet', props: { 'sys:name': 'Base' } },
  { op: 'create', id: 's1', kind: 'tokenSet', props: { 'sys:name': 'Dark' } },
  {
    op: 'create',
    id: 'n0',
    kind: 'node',
    props: {
      'sys:type': 'frame',
      'sys:placement': { parentId: 'p0', parentKind: 'page', index: 'a0' },
    },
  },
  {
    op: 'create',
    id: 'n1',
    kind: 'node',
    props: {
      'sys:type': 'text',
      'sys:placement': { parentId: 'n0', index: 'a0' },
    },
  },
  {
    op: 'create',
    id: 'g0',
    kind: 'program',
    props: { name: 'Glow', role: 'effect', source: 'a' },
  },
  { op: 'create', id: 'k0', kind: 'token', props: { setId: 's0', path: 'a' } },
];

export const arbitraryBatches = fc
  .array(fc.array(op, { minLength: 1, maxLength: 3 }), {
    minLength: 1,
    maxLength: 40,
  })
  .map((batches) => [PRELUDE, ...batches]);
