import { describe, expect, it } from 'vitest';
import {
  emptyDocument,
  type CrystalAttrs,
  type CrystalPatchOp,
} from '@repo/crystal-format';
import type { ValidCompletion } from '@/features/canvas-autocomplete/types';
import { canonicalPatchKey } from '@/features/canvas-autocomplete/voting/canonicalPatchKey';
import { longTextDoc } from './_longText';

// Hand-built patches: pin the key's rules without going through parse / validation.
const addRect = (
  id: string,
  parentId: string | null,
  attrs: CrystalAttrs,
): CrystalPatchOp => ({
  op: 'add',
  index: 0,
  node: { id, type: 'rect', pageId: 'p1', parentId, attrs, text: null },
});
const completion = (
  patch: readonly CrystalPatchOp[],
  addedIds: readonly string[],
): ValidCompletion => ({
  kind: 'patch',
  patch,
  candidateDoc: emptyDocument(),
  addedIds,
  changedIds: [],
});

describe('canonicalPatchKey (hand-built patches)', () => {
  it('renames invented IDs consistently through additions, moves and reorder lists', () => {
    const a = completion(
      [addRect('f1', null, { x: 0 }), addRect('r1', 'f1', { x: 1 })],
      ['f1', 'r1'],
    );
    const b = completion(
      [addRect('zz', null, { x: 0 }), addRect('yy', 'zz', { x: 1 })],
      ['zz', 'yy'],
    );
    expect(canonicalPatchKey(a)).toBe(canonicalPatchKey(b));

    const ops = (frame: string, rect: string): CrystalPatchOp[] => [
      addRect(frame, null, { x: 0 }),
      { op: 'move', id: 'existing', pageId: 'p1', parentId: frame, index: 0 },
      { op: 'reorder', pageId: 'p1', parentId: null, order: ['loose', frame] },
      addRect(rect, frame, { x: 1 }),
    ];
    const ordered = completion(ops('f1', 'r1'), ['f1', 'r1']);
    const renamed = completion(ops('zz', 'yy'), ['zz', 'yy']);
    expect(canonicalPatchKey(ordered)).toBe(canonicalPatchKey(renamed));
    const moved = completion(
      [
        addRect('f1', null, { x: 0 }),
        {
          op: 'move',
          id: 'existing',
          pageId: 'p1',
          parentId: 'other',
          index: 0,
        },
      ],
      ['f1'],
    );
    expect(canonicalPatchKey(moved)).not.toBe(
      canonicalPatchKey(completion(ops('f1', 'r1').slice(0, 2), ['f1'])),
    );
  });

  it('rounds geometry and nested values without collapsing distinct fractions or extra attributes', () => {
    const key = (id: string, attrs: CrystalAttrs) =>
      canonicalPatchKey(completion([addRect(id, null, attrs)], [id]));
    expect(key('n1', { x: 10.2 })).toBe(key('n2', { x: 10.4 }));
    const first = completion([addRect('d', null, { x: 360, w: 100 })], ['d']);
    const firstKey = canonicalPatchKey(first);
    expect(firstKey).toBe(key('zz', { x: 360.4, w: 99.6 }));
    expect(firstKey).toBe(canonicalPatchKey(first));
    expect(firstKey).not.toBe(key('d', { x: 480, w: 100 }));
    expect(firstKey).not.toBe(key('d', { x: 360, w: 100, radius: 8 }));
    expect(key('n1', { x: 0 })).not.toBe(key('n1', { x: 0, radius: 8 }));

    const opacity = key('n2', { x: 0, opacity: 0.4 });
    expect(key('n1', { x: 0, opacity: 0.1 })).not.toBe(opacity);
    expect(opacity).toBe(key('n3', { x: 0, opacity: 0.401 }));
    expect(key('n1', { padding: [8.2, 16], shadow: { x: 3.4 } })).toBe(
      key('n2', { padding: [7.8, 16], shadow: { x: 2.6 } }),
    );
  });

  it('keeps existing parent and set target IDs while ignoring attribute and unset order', () => {
    const underA = completion([addRect('n1', 'frameA', { x: 0 })], ['n1']);
    const underB = completion([addRect('n1', 'frameB', { x: 0 })], ['n1']);
    expect(canonicalPatchKey(underA)).not.toBe(canonicalPatchKey(underB));

    const ordered = completion(
      [
        {
          op: 'set',
          id: 'e1',
          attrs: { x: 1, y: 2 },
          unset: ['fill', 'blend'],
        },
      ],
      [],
    );
    const shuffled = completion(
      [
        {
          op: 'set',
          id: 'e1',
          attrs: { y: 2, x: 1 },
          unset: ['blend', 'fill'],
        },
      ],
      [],
    );
    expect(canonicalPatchKey(ordered)).toBe(canonicalPatchKey(shuffled));

    const first = completion(
      [{ op: 'set', id: 'e1', attrs: { x: 1 }, unset: [] }],
      [],
    );
    const second = completion(
      [{ op: 'set', id: 'e2', attrs: { x: 1 }, unset: [] }],
      [],
    );
    expect(canonicalPatchKey(first)).not.toBe(canonicalPatchKey(second));
  });

  it('keys a text doc longer than an ordinary canonical field', () => {
    const doc = longTextDoc('a');
    const added = completion(
      [
        {
          op: 'add',
          index: 0,
          node: {
            id: 't1',
            type: 'text',
            pageId: 'p1',
            parentId: null,
            attrs: { x: 0 },
            text: doc,
          },
        },
      ],
      ['t1'],
    );
    const edited = completion([{ op: 'text', id: 'e1', doc }], []);
    expect(canonicalPatchKey(added)).toContain('"#0"');
    expect(canonicalPatchKey(edited)).toBe(
      canonicalPatchKey(
        completion([{ op: 'text', id: 'e1', doc: longTextDoc('a') }], []),
      ),
    );
    expect(canonicalPatchKey(edited)).not.toBe(
      canonicalPatchKey(
        completion([{ op: 'text', id: 'e1', doc: longTextDoc('b') }], []),
      ),
    );
  });
});
