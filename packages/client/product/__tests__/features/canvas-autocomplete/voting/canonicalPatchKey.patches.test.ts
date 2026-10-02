import { describe, expect, it } from 'vitest';
import { emptyDocument, type CrystalAttrs, type CrystalPatchOp } from '@repo/crystal-format';
import type { ValidCompletion } from '@/features/canvas-autocomplete/types';
import { canonicalPatchKey } from '@/features/canvas-autocomplete/voting/canonicalPatchKey';
import { longTextDoc } from './_longText';

// Hand-built patches: pin the key's rules without going through parse / validation.
const addRect = (id: string, parentId: string | null, attrs: CrystalAttrs): CrystalPatchOp => ({
  op: 'add',
  index: 0,
  node: { id, type: 'rect', pageId: 'p1', parentId, attrs, text: null },
});
const completion = (patch: readonly CrystalPatchOp[], addedIds: readonly string[]): ValidCompletion => ({
  kind: 'patch',
  patch,
  candidateDoc: emptyDocument(),
  addedIds,
  changedIds: [],
});

describe('canonicalPatchKey (hand-built patches)', () => {
  it('renames invented ids by order of appearance, parent links included', () => {
    const a = completion([addRect('f1', null, { x: 0 }), addRect('r1', 'f1', { x: 1 })], ['f1', 'r1']);
    const b = completion([addRect('zz', null, { x: 0 }), addRect('yy', 'zz', { x: 1 })], ['zz', 'yy']);
    expect(canonicalPatchKey(a)).toBe(canonicalPatchKey(b));
  });
  it('renames invented ids inside move parents and reorder lists', () => {
    const ops = (frame: string, rect: string): CrystalPatchOp[] => [
      addRect(frame, null, { x: 0 }),
      { op: 'move', id: 'existing', pageId: 'p1', parentId: frame, index: 0 },
      { op: 'reorder', pageId: 'p1', parentId: null, order: ['loose', frame] },
      addRect(rect, frame, { x: 1 }),
    ];
    const a = completion(ops('f1', 'r1'), ['f1', 'r1']);
    const b = completion(ops('zz', 'yy'), ['zz', 'yy']);
    expect(canonicalPatchKey(a)).toBe(canonicalPatchKey(b));
    const moved = completion(
      [addRect('f1', null, { x: 0 }), { op: 'move', id: 'existing', pageId: 'p1', parentId: 'other', index: 0 }],
      ['f1'],
    );
    expect(canonicalPatchKey(moved)).not.toBe(canonicalPatchKey(completion(ops('f1', 'r1').slice(0, 2), ['f1'])));
  });
  it('keeps an existing parent id as-is', () => {
    const a = completion([addRect('n1', 'frameA', { x: 0 })], ['n1']);
    const b = completion([addRect('n1', 'frameB', { x: 0 })], ['n1']);
    expect(canonicalPatchKey(a)).not.toBe(canonicalPatchKey(b));
  });
  it('rounds geometry to the unit', () => {
    const a = completion([addRect('n1', null, { x: 10.2 })], ['n1']);
    const b = completion([addRect('n2', null, { x: 10.4 })], ['n2']);
    expect(canonicalPatchKey(a)).toBe(canonicalPatchKey(b));
  });
  it('keeps fractions apart to 0.01', () => {
    const a = completion([addRect('n1', null, { x: 0, opacity: 0.1 })], ['n1']);
    const b = completion([addRect('n2', null, { x: 0, opacity: 0.4 })], ['n2']);
    expect(canonicalPatchKey(a)).not.toBe(canonicalPatchKey(b));
    const c = completion([addRect('n3', null, { x: 0, opacity: 0.401 })], ['n3']);
    expect(canonicalPatchKey(b)).toBe(canonicalPatchKey(c));
  });
  it('rounds numbers nested inside attribute values', () => {
    const a = completion([addRect('n1', null, { padding: [8.2, 16], shadow: { x: 3.4 } })], ['n1']);
    const b = completion([addRect('n2', null, { padding: [7.8, 16], shadow: { x: 2.6 } })], ['n2']);
    expect(canonicalPatchKey(a)).toBe(canonicalPatchKey(b));
  });
  it('separates an add that carries an extra attribute', () => {
    const a = completion([addRect('n1', null, { x: 0 })], ['n1']);
    const b = completion([addRect('n1', null, { x: 0, radius: 8 })], ['n1']);
    expect(canonicalPatchKey(a)).not.toBe(canonicalPatchKey(b));
  });
  it('ignores attribute and unset order on set ops', () => {
    const a = completion([{ op: 'set', id: 'e1', attrs: { x: 1, y: 2 }, unset: ['fill', 'blend'] }], []);
    const b = completion([{ op: 'set', id: 'e1', attrs: { y: 2, x: 1 }, unset: ['blend', 'fill'] }], []);
    expect(canonicalPatchKey(a)).toBe(canonicalPatchKey(b));
  });
  it('separates set ops on different existing nodes', () => {
    const a = completion([{ op: 'set', id: 'e1', attrs: { x: 1 }, unset: [] }], []);
    const b = completion([{ op: 'set', id: 'e2', attrs: { x: 1 }, unset: [] }], []);
    expect(canonicalPatchKey(a)).not.toBe(canonicalPatchKey(b));
  });
  it('keys a text doc longer than an ordinary canonical field', () => {
    const doc = longTextDoc('a');
    const added = completion(
      [{ op: 'add', index: 0, node: { id: 't1', type: 'text', pageId: 'p1', parentId: null, attrs: { x: 0 }, text: doc } }],
      ['t1'],
    );
    const edited = completion([{ op: 'text', id: 'e1', doc }], []);
    expect(canonicalPatchKey(added)).toContain('"#0"');
    expect(canonicalPatchKey(edited)).toBe(canonicalPatchKey(completion([{ op: 'text', id: 'e1', doc: longTextDoc('a') }], [])));
    expect(canonicalPatchKey(edited)).not.toBe(canonicalPatchKey(completion([{ op: 'text', id: 'e1', doc: longTextDoc('b') }], [])));
  });
});
