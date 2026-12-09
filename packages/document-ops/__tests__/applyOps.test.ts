import { describe, expect, it } from 'vitest';
import {
  applyOps,
  CompactDocumentState,
  encodeBase64,
  type BatchResult,
  type ClientBatch,
  type DocumentOp,
} from '../src';

let nextSeq = 1;
function apply(
  state: CompactDocumentState,
  ops: DocumentOp[],
  opId = `op-${nextSeq}`,
): BatchResult {
  const batch: ClientBatch = { opId, baseSeq: state.headSeq, ops };
  const seq = state.headSeq + 1;
  nextSeq++;
  return applyOps(state, batch, seq);
}

function seeded(): CompactDocumentState {
  const state = new CompactDocumentState();
  expect(
    apply(state, [
      {
        op: 'create',
        id: 'p1',
        kind: 'page',
        props: {
          'sys:name': 'Page 1',
          'sys:placement': { parentId: null, index: 'a0' },
        },
      },
      {
        op: 'create',
        id: 'f1',
        kind: 'node',
        props: {
          'sys:type': 'frame',
          'sys:placement': { parentId: 'p1', parentKind: 'page', index: 'a0' },
        },
      },
      {
        op: 'create',
        id: 'r1',
        kind: 'node',
        props: {
          'sys:type': 'rect',
          'sys:placement': { parentId: 'f1', index: 'a0' },
          'transform:x': 10,
        },
      },
      {
        op: 'create',
        id: 't1',
        kind: 'node',
        props: {
          'sys:type': 'text',
          'sys:placement': { parentId: 'f1', index: 'a1' },
        },
      },
    ]).status,
  ).toBe('accepted');
  return state;
}

function rejection(result: BatchResult) {
  if (result.status !== 'rejected') throw new Error('expected a rejection');
  return result.rejection;
}

describe('applyOps', () => {
  it('applies a batch at the given seq, last writer wins per property', () => {
    const state = seeded();
    expect(
      apply(state, [
        { op: 'set', kind: 'node', id: 'r1', key: 'transform:x', value: 20 },
      ]),
    ).toEqual({
      status: 'accepted',
      opId: expect.any(String),
      seq: 2,
    });
    expect(
      apply(state, [
        { op: 'set', kind: 'node', id: 'r1', key: 'transform:x', value: 30 },
      ]).status,
    ).toBe('accepted');
    expect(state.get('node', 'r1', 'transform:x')).toBe(30);
    expect(state.headSeq).toBe(3);
    apply(state, [
      { op: 'set', kind: 'node', id: 'r1', key: 'transform:x', absent: true },
    ]);
    expect(state.get('node', 'r1', 'transform:x')).toBeUndefined();
    expect([...state.props('node', 'r1')].map(([key]) => key)).not.toContain(
      'transform:x',
    );
  });

  it('rejects a whole batch when one op fails, leaving the state untouched', () => {
    const state = seeded();
    const before = state.canonicalCells();
    const result = apply(state, [
      { op: 'set', kind: 'node', id: 'r1', key: 'transform:x', value: 99 },
      { op: 'set', kind: 'node', id: 'missing', key: 'transform:x', value: 1 },
    ]);
    expect(rejection(result)).toMatchObject({
      code: 'missing-entity',
      opIndex: 1,
      entityKind: 'node',
      entityId: 'missing',
    });
    expect(state.canonicalCells()).toBe(before);
    expect(state.headSeq).toBe(1);
  });

  it('refuses a placement that makes a cycle', () => {
    const state = seeded();
    expect(
      rejection(
        apply(state, [
          {
            op: 'set',
            kind: 'node',
            id: 'f1',
            key: 'sys:placement',
            value: { parentId: 'r1', index: 'a0' },
          },
        ]),
      ),
    ).toMatchObject({ code: 'cycle', opIndex: 0 });
    expect(
      rejection(
        apply(state, [
          {
            op: 'set',
            kind: 'node',
            id: 'f1',
            key: 'sys:placement',
            value: { parentId: 'f1', index: 'a0' },
          },
        ]),
      ).code,
    ).toBe('cycle');
  });

  it('refuses writes into a deleted page until the page is restored', () => {
    const state = seeded();
    expect(
      apply(state, [{ op: 'tombstone', kind: 'page', id: 'p1' }]).status,
    ).toBe('accepted');
    expect(state.isDeleted('node', 'f1')).toBe(true);
    expect(state.isDeleted('node', 'r1')).toBe(true);
    expect(
      rejection(
        apply(state, [
          { op: 'set', kind: 'node', id: 'r1', key: 'transform:x', value: 1 },
        ]),
      ).code,
    ).toBe('deleted-parent');
    expect(
      rejection(
        apply(state, [
          { op: 'set', kind: 'page', id: 'p1', key: 'sys:name', value: 'X' },
        ]),
      ).code,
    ).toBe('deleted-entity');
    expect(
      rejection(
        apply(state, [
          {
            op: 'create',
            id: 'n2',
            kind: 'node',
            props: {
              'sys:type': 'rect',
              'sys:placement': { parentId: 'r1', index: 'a0' },
            },
          },
        ]),
      ).code,
    ).toBe('deleted-parent');
    // Delete wins: a live node on a deleted page cannot be moved out of it.
    apply(state, [
      {
        op: 'create',
        id: 'p2',
        kind: 'page',
        props: {
          'sys:name': 'Page 2',
          'sys:placement': { parentId: null, index: 'b0' },
        },
      },
    ]);
    expect(
      rejection(
        apply(state, [
          {
            op: 'set',
            kind: 'node',
            id: 'r1',
            key: 'sys:placement',
            value: { parentId: 'p2', parentKind: 'page', index: 'b0' },
          },
        ]),
      ).code,
    ).toBe('deleted-parent');
    // Undo of the delete: restore, then edit, in one batch.
    expect(
      apply(state, [
        {
          op: 'set',
          kind: 'page',
          id: 'p1',
          key: 'sys:tombstone',
          absent: true,
        },
        { op: 'set', kind: 'node', id: 'r1', key: 'transform:x', value: 5 },
      ]).status,
    ).toBe('accepted');
    expect(state.isDeleted('node', 'r1')).toBe(false);
    expect(state.get('node', 'r1', 'transform:x')).toBe(5);
  });

  it('keeps an orphan live: a node tombstone does not cascade to the nodes under it', () => {
    const state = seeded();
    // Deleting a subtree tombstones it node by node; here a peer's r1 survived its parent's delete.
    expect(
      apply(state, [{ op: 'tombstone', kind: 'node', id: 'f1' }]).status,
    ).toBe('accepted');
    expect(state.isDeleted('node', 'f1')).toBe(true);
    expect(state.isDeleted('node', 'r1')).toBe(false);
    // The orphan takes writes, text and a move out; nothing is placed under the tombstoned parent.
    expect(
      apply(state, [
        { op: 'set', kind: 'node', id: 'r1', key: 'transform:x', value: 1 },
      ]).status,
    ).toBe('accepted');
    expect(
      apply(state, [
        { op: 'text', id: 't1', update: encodeBase64(new Uint8Array([0, 0])) },
      ]).status,
    ).toBe('accepted');
    expect(
      rejection(
        apply(state, [
          { op: 'set', kind: 'node', id: 'f1', key: 'transform:x', value: 1 },
        ]),
      ).code,
    ).toBe('deleted-entity');
    expect(
      rejection(
        apply(state, [
          {
            op: 'create',
            id: 'n2',
            kind: 'node',
            props: {
              'sys:type': 'rect',
              'sys:placement': { parentId: 'f1', index: 'a0' },
            },
          },
        ]),
      ).code,
    ).toBe('deleted-parent');
    expect(
      apply(state, [
        {
          op: 'set',
          kind: 'node',
          id: 'r1',
          key: 'sys:placement',
          value: { parentId: 'p1', parentKind: 'page', index: 'b0' },
        },
      ]).status,
    ).toBe('accepted');
    expect(state.isDeleted('node', 'r1')).toBe(false);
    // Under an orphan, nodes may be created too: it is live.
    expect(
      apply(state, [
        {
          op: 'create',
          id: 'n3',
          kind: 'node',
          props: {
            'sys:type': 'frame',
            'sys:placement': { parentId: 't1', index: 'a0' },
          },
        },
      ]).status,
    ).toBe('accepted');
    // A page delete still reaches through tombstoned nodes to their orphans.
    apply(state, [{ op: 'tombstone', kind: 'page', id: 'p1' }]);
    expect(state.isDeleted('node', 't1')).toBe(true);
    expect(state.isDeleted('node', 'n3')).toBe(true);
  });

  it('restores a deleted child only after relocation to a live owner', () => {
    const state = seeded();
    apply(state, [
      { op: 'tombstone', kind: 'node', id: 'r1' },
      { op: 'tombstone', kind: 'node', id: 'f1' },
    ]);
    expect(
      rejection(
        apply(state, [
          {
            op: 'set',
            kind: 'node',
            id: 'r1',
            key: 'sys:tombstone',
            absent: true,
          },
        ]),
      ).code,
    ).toBe('deleted-parent');
    // Anything but the owner reference stays refused on the deleted entity.
    expect(
      rejection(
        apply(state, [
          { op: 'set', kind: 'node', id: 'r1', key: 'transform:x', value: 1 },
        ]),
      ).code,
    ).toBe('deleted-entity');
    expect(
      apply(state, [
        {
          op: 'set',
          kind: 'node',
          id: 'r1',
          key: 'sys:placement',
          value: { parentId: 'p1', parentKind: 'page', index: 'b0' },
        },
        {
          op: 'set',
          kind: 'node',
          id: 'r1',
          key: 'sys:tombstone',
          absent: true,
        },
        { op: 'set', kind: 'node', id: 'r1', key: 'transform:x', value: 3 },
      ]).status,
    ).toBe('accepted');
    expect(state.isDeleted('node', 'r1')).toBe(false);
    expect(state.isDeleted('node', 'f1')).toBe(true);
    // ...but not under a deleted owner.
    apply(state, [{ op: 'tombstone', kind: 'node', id: 'r1' }]);
    expect(
      rejection(
        apply(state, [
          {
            op: 'set',
            kind: 'node',
            id: 'r1',
            key: 'sys:placement',
            value: { parentId: 'f1', index: 'a0' },
          },
        ]),
      ).code,
    ).toBe('deleted-parent');
  });

  it('sees earlier ops of the same batch', () => {
    const state = seeded();
    expect(
      apply(state, [
        {
          op: 'create',
          id: 'g',
          kind: 'node',
          props: {
            'sys:type': 'frame',
            'sys:placement': {
              parentId: 'p1',
              parentKind: 'page',
              index: 'b0',
            },
          },
        },
        {
          op: 'set',
          kind: 'node',
          id: 'r1',
          key: 'sys:placement',
          value: { parentId: 'g', index: 'a0' },
        },
      ]).status,
    ).toBe('accepted');
    expect(state.ownerOf('node', 'r1')).toEqual({ kind: 'node', id: 'g' });
  });

  it('checks owner kinds and required properties', () => {
    const state = seeded();
    expect(
      rejection(
        apply(state, [
          {
            op: 'create',
            id: 'x',
            kind: 'node',
            props: {
              'sys:type': 'rect',
              'sys:placement': { parentId: null, index: 'a0' },
            },
          },
        ]),
      ).code,
    ).toBe('invalid-parent-kind');
    expect(
      rejection(
        apply(state, [
          {
            op: 'create',
            id: 'x',
            kind: 'node',
            props: { 'sys:placement': { parentId: 'p1', index: 'a0' } },
          },
        ]),
      ).code,
    ).toBe('schema');
    expect(
      rejection(
        apply(state, [
          { op: 'create', id: 'tok', kind: 'token', props: { setId: 'nope' } },
        ]),
      ).code,
    ).toBe('missing-parent');
    expect(
      rejection(
        apply(state, [
          { op: 'create', id: 'tok', kind: 'token', props: { setId: 'f1' } },
        ]),
      ).code,
    ).toBe('missing-parent');
    expect(
      apply(state, [
        {
          op: 'create',
          id: 'set',
          kind: 'tokenSet',
          props: { 'sys:name': 'Base' },
        },
        {
          op: 'create',
          id: 'tok',
          kind: 'token',
          props: {
            setId: 'set',
            path: 'color.bg',
            type: 'color',
            value: { source: '#fff' },
          },
        },
      ]).status,
    ).toBe('accepted');
    expect(
      rejection(
        apply(state, [
          { op: 'set', kind: 'token', id: 'tok', key: 'setId', absent: true },
        ]),
      ).code,
    ).toBe('schema');
    expect(
      rejection(
        apply(state, [
          { op: 'create', id: 'set', kind: 'tokenSet', props: {} },
        ]),
      ).code,
    ).toBe('id-collision');
    expect(
      rejection(
        apply(state, [
          {
            op: 'set',
            kind: 'tokenSet',
            id: 'set',
            key: 'sys:placement',
            value: { parentId: null, index: 'a' },
          },
        ]),
      ).code,
    ).toBe('schema');
  });

  it('creates, sets and tombstones a program entity', () => {
    const state = new CompactDocumentState();
    const props = {
      name: 'Glow',
      role: 'effect',
      source: 'half4 main(float2 p){return half4(1);}',
      inputs: [],
    };
    expect(
      apply(state, [{ op: 'create', id: 'prog', kind: 'program', props }])
        .status,
    ).toBe('accepted');
    expect(
      apply(state, [
        { op: 'set', kind: 'program', id: 'prog', key: 'pass', value: 'blur' },
      ]).status,
    ).toBe('accepted');
    expect(state.get('program', 'prog', 'pass')).toBe('blur');
    expect(
      apply(state, [{ op: 'tombstone', kind: 'program', id: 'prog' }]).status,
    ).toBe('accepted');
    expect(state.get('program', 'prog', 'sys:tombstone')).toBe(true);
  });

  it('rejects a program create without source', () => {
    const state = new CompactDocumentState();
    const result = apply(state, [
      {
        op: 'create',
        id: 'prog',
        kind: 'program',
        props: { name: 'Glow', role: 'effect' },
      },
    ]);
    expect(rejection(result).code).toBe('schema');
  });

  it('addresses entities by kind: one id may name a Token Set and a Theme, and a page parent is stated', () => {
    const state = seeded();
    expect(
      apply(state, [
        {
          op: 'create',
          id: 'light',
          kind: 'tokenSet',
          props: { 'sys:name': 'Light' },
        },
        {
          op: 'create',
          id: 'light',
          kind: 'theme',
          props: { 'sys:name': 'Light' },
        },
      ]).status,
    ).toBe('accepted');
    expect(state.get('tokenSet', 'light', 'sys:name')).toBe('Light');
    expect(state.exists('themeGroup', 'light')).toBe(false);
    // Without `parentKind` a node's parent is a NODE, and there is no node p1.
    expect(
      rejection(
        apply(state, [
          {
            op: 'create',
            id: 'x',
            kind: 'node',
            props: {
              'sys:type': 'rect',
              'sys:placement': { parentId: 'p1', index: 'a0' },
            },
          },
        ]),
      ).code,
    ).toBe('missing-parent');
    expect(
      rejection(
        apply(state, [
          {
            op: 'create',
            id: 'x',
            kind: 'node',
            props: {
              'sys:type': 'rect',
              'sys:placement': {
                parentId: 'p1',
                parentKind: 'tokenSet',
                index: 'a0',
              },
            },
          },
        ]),
      ).code,
    ).toBe('invalid-parent-kind');
  });

  it('bounds values and refuses non-JSON', () => {
    const state = seeded();
    let deep: unknown = 0;
    for (let i = 0; i < 100; i++) deep = [deep];
    expect(
      rejection(
        apply(state, [
          { op: 'set', kind: 'node', id: 'r1', key: 'k', value: deep as never },
        ]),
      ).code,
    ).toBe('too-large');
    expect(
      rejection(
        apply(state, [
          { op: 'set', kind: 'node', id: 'r1', key: 'k', value: Number.NaN },
        ]),
      ).code,
    ).toBe('schema');
    expect(
      rejection(
        apply(state, [
          {
            op: 'set',
            kind: 'node',
            id: 'r1',
            key: 'k',
            value: new Date() as never,
          },
        ]),
      ).code,
    ).toBe('schema');
  });

  it('accepts text updates only for live text nodes', () => {
    const state = seeded();
    const update = encodeBase64(new Uint8Array([1, 2, 3]));
    expect(apply(state, [{ op: 'text', id: 't1', update }]).status).toBe(
      'accepted',
    );
    expect(state.textUpdates('t1')).toEqual([new Uint8Array([1, 2, 3])]);
    expect(
      rejection(apply(state, [{ op: 'text', id: 'r1', update }])).code,
    ).toBe('schema');
    expect(
      rejection(apply(state, [{ op: 'text', id: 't1', update: 'not base64!' }]))
        .code,
    ).toBe('schema');
  });

  it('refuses a baseSeq ahead of the head and a non-increasing seq', () => {
    const state = seeded();
    expect(
      rejection(
        applyOps(
          state,
          {
            opId: 'a',
            baseSeq: 5,
            ops: [{ op: 'tombstone', kind: 'node', id: 'r1' }],
          },
          2,
        ),
      ).code,
    ).toBe('schema');
    expect(() =>
      applyOps(
        state,
        {
          opId: 'a',
          baseSeq: 1,
          ops: [{ op: 'tombstone', kind: 'node', id: 'r1' }],
        },
        1,
      ),
    ).toThrow(RangeError);
  });

  it('lets an injected policy refuse a placement or a value', () => {
    const state = seeded();
    const result = applyOps(
      state,
      {
        opId: 'p',
        baseSeq: 1,
        ops: [
          {
            op: 'set',
            kind: 'node',
            id: 'r1',
            key: 'sys:placement',
            value: { parentId: 'p1', parentKind: 'page', index: 'z' },
          },
        ],
      },
      2,
      {
        validatePlacement: (_view, child, parent) =>
          child.id === 'r1' && parent?.kind === 'page'
            ? 'rects stay in frames'
            : null,
      },
    );
    expect(rejection(result)).toMatchObject({
      code: 'policy',
      message: 'rects stay in frames',
    });
  });
});
