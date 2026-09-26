import { describe, expect, it } from 'vitest';
import { emptyDocument, type CrystalAttrs, type CrystalPatchOp } from '@repo/crystal-format';
import type { ValidCompletion } from '@/features/canvas-autocomplete/types';
import { canonicalPatchKey } from '@/features/canvas-autocomplete/voting/canonicalPatchKey';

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
  it('keeps an existing parent id as-is', () => {
    const a = completion([addRect('n1', 'frameA', { x: 0 })], ['n1']);
    const b = completion([addRect('n1', 'frameB', { x: 0 })], ['n1']);
    expect(canonicalPatchKey(a)).not.toBe(canonicalPatchKey(b));
  });
  it('rounds numbers nested inside attribute values', () => {
    const a = completion([addRect('n1', null, { padding: [8.2, 16], shadow: { x: 3.4 } })], ['n1']);
    const b = completion([addRect('n2', null, { padding: [7.8, 16], shadow: { x: 2.6 } })], ['n2']);
    expect(canonicalPatchKey(a)).toBe(canonicalPatchKey(b));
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
});
