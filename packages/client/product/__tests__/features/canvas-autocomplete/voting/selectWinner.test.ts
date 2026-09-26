import { describe, expect, it } from 'vitest';
import type { CompletionVerdict, ValidCompletion } from '@/features/canvas-autocomplete/types';
import { selectWinner } from '@/features/canvas-autocomplete/voting/selectWinner';
import { emptyDocument } from '@repo/crystal-format';
import { longTextDoc } from './_longText';

const valid = (x: number): ValidCompletion => ({
  kind: 'patch',
  patch: [{ op: 'add', index: 0, node: { id: `n${x}`, type: 'rect', pageId: 'p1', parentId: null, attrs: { x, y: 0, w: 10, h: 10 }, text: null } }],
  candidateDoc: emptyDocument(),
  addedIds: [`n${x}`],
  changedIds: [],
});
const rejected: CompletionVerdict = { kind: 'rejected', reason: 'unparseable' };

describe('selectWinner', () => {
  it('needs two agreeing patches out of three', () => {
    const win = selectWinner([valid(10), valid(10), valid(50)], 3);
    expect('votes' in win && win.votes).toBe(2);
    expect(selectWinner([valid(10), valid(20), valid(30)], 3)).toEqual({ reason: 'no-consensus' });
  });
  it('treats rejected slots as abstentions and reports none-valid when all abstain', () => {
    const win = selectWinner([valid(10), rejected, valid(10)], 3);
    expect('votes' in win && win.votes).toBe(2);
    expect(selectWinner([valid(10), rejected, rejected], 3)).toEqual({ reason: 'no-consensus' });
    expect(selectWinner([rejected, rejected, rejected], 3)).toEqual({ reason: 'none-valid' });
  });
  it('accepts the only valid reply when k is 1', () => {
    const win = selectWinner([valid(10)], 1);
    expect('votes' in win && win.votes).toBe(1);
    expect(selectWinner([rejected], 1)).toEqual({ reason: 'none-valid' });
  });
  it('resolves a vote whose slots carry a text doc longer than an ordinary canonical field', () => {
    const long: ValidCompletion = { ...valid(0), patch: [{ op: 'text', id: 'e1', doc: longTextDoc('a') }], addedIds: [] };
    const win = selectWinner([long, valid(10), long], 3);
    expect('votes' in win && win.votes).toBe(2);
    expect('completion' in win && win.completion).toBe(long);
    expect(selectWinner([long, valid(10), valid(10)], 3)).toMatchObject({ votes: 2 });
  });
  it('counts a slot that cannot be keyed as an abstention', () => {
    const unkeyable: ValidCompletion = { ...valid(10), patch: [{ op: 'set', id: 'e1', attrs: { x: Number.NaN }, unset: [] }] };
    expect(selectWinner([unkeyable, valid(10), valid(10)], 3)).toMatchObject({ votes: 2 });
    expect(selectWinner([unkeyable, valid(10)], 3)).toEqual({ reason: 'no-consensus' });
    expect(selectWinner([unkeyable, rejected], 3)).toEqual({ reason: 'none-valid' });
  });
});
