import { describe, expect, it } from 'vitest';
import type { ProgramDefinition } from '@repo/paint';
import { applyPatchToModel } from '../../src/diff/applyToModel';
import { diff } from '../../src/diff/diff';
import { merge3 } from '../../src/diff/merge3';
import { documentEquals, emptyDocument } from '../../src/model/document';
import { programsById } from '../../src/model/programs';
import type { CrystalDocument } from '../../src/model/types';

const program = (id: string, name = id, source = 'half4 main(float2 p) { return half4(1); }'): ProgramDefinition =>
  ({ id, name, role: 'fill', source, inputs: [] });

const docWith = (...programs: ProgramDefinition[]): CrystalDocument =>
  ({ ...emptyDocument(), pages: [{ id: 'p', name: 'Page' }], programs: programsById(programs) });

describe('diff of programs', () => {
  it('emits program add, update and remove, after themes and before page adds', () => {
    const a = docWith(program('keep'), program('change'), program('gone'));
    const b = { ...docWith(program('keep'), program('change', 'Changed'), program('new')), pages: [{ id: 'p', name: 'Page' }, { id: 'q', name: 'Q' }] };
    const ops = diff(a, b);
    expect(ops.map((op) => [op.op, 'action' in op ? op.action : null, 'id' in op ? op.id : null])).toEqual([
      ['program', 'remove', 'gone'],
      ['program', 'update', 'change'],
      ['program', 'add', 'new'],
      ['page', 'add', 'q'],
    ]);
    expect(documentEquals(applyPatchToModel(a, ops), b)).toBe(true);
  });

  it('is empty for equal program maps', () => {
    expect(diff(docWith(program('a')), docWith(program('a')))).toEqual([]);
  });
});

describe('merge3 of programs', () => {
  it('merges disjoint program edits without conflict', () => {
    const base = docWith(program('a'), program('b'));
    const ours = docWith(program('a', 'A2'), program('b'));
    const theirs = docWith(program('a'), program('b', 'B2'), program('c'));
    const { patch, conflicts } = merge3(base, ours, theirs, { sameAttr: 'ours' });
    expect(conflicts).toEqual([]);
    expect(documentEquals(applyPatchToModel(theirs, patch), docWith(program('a', 'A2'), program('b', 'B2'), program('c')))).toBe(true);
  });

  it('resolves the same program edited on both sides by sameAttr and reports it', () => {
    const base = docWith(program('a'));
    const ours = docWith(program('a', 'Ours'));
    const theirs = docWith(program('a', 'Theirs'));
    const oursWin = merge3(base, ours, theirs, { sameAttr: 'ours' });
    expect(oursWin.conflicts).toEqual([{ kind: 'program', id: 'a', resolvedWith: 'ours' }]);
    expect(applyPatchToModel(theirs, oursWin.patch).programs.get('a')?.name).toBe('Ours');
    const theirsWin = merge3(base, ours, theirs, { sameAttr: 'theirs' });
    expect(theirsWin.conflicts).toEqual([{ kind: 'program', id: 'a', resolvedWith: 'theirs' }]);
    expect(applyPatchToModel(theirs, theirsWin.patch).programs.get('a')?.name).toBe('Theirs');
  });

  it('is silent when both sides made the identical change, and resolves remove against edit', () => {
    const base = docWith(program('a'));
    expect(merge3(base, docWith(program('a', 'Same')), docWith(program('a', 'Same')), { sameAttr: 'theirs' }).conflicts).toEqual([]);
    expect(merge3(base, docWith(), docWith(), { sameAttr: 'theirs' })).toEqual({ patch: [], conflicts: [] });
    const removed = merge3(base, docWith(), docWith(program('a', 'Edited')), { sameAttr: 'theirs' });
    expect(removed.conflicts).toEqual([{ kind: 'program', id: 'a', resolvedWith: 'theirs' }]);
    expect(removed.patch).toEqual([]);
  });
});
