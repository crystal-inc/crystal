import { describe, expect, it } from 'vitest';
import type {
  CompletionVerdict,
  ValidCompletion,
} from '@/features/canvas-autocomplete/types';
import { selectWinner } from '@/features/canvas-autocomplete/voting/selectWinner';
import { emptyDocument } from '@repo/crystal-format';
import { longTextDoc } from './_longText';

const valid = (x: number): ValidCompletion => ({
  kind: 'patch',
  patch: [
    {
      op: 'add',
      index: 0,
      node: {
        id: `n${x}`,
        type: 'rect',
        pageId: 'p1',
        parentId: null,
        attrs: { x, y: 0, w: 10, h: 10 },
        text: null,
      },
    },
  ],
  candidateDoc: emptyDocument(),
  addedIds: [`n${x}`],
  changedIds: [],
});
const rejected: CompletionVerdict = { kind: 'rejected', reason: 'unparseable' };

describe('selectWinner', () => {
  it('requires a majority of requested slots and counts rejected replies as abstentions', () => {
    const first = valid(10);
    const agreement = valid(10);
    const third = valid(50);
    const majority = selectWinner([first, agreement, third], 3);
    expect('votes' in majority && majority.votes).toBe(2);
    expect(selectWinner([first, valid(20), valid(30)], 3)).toEqual({
      reason: 'no-consensus',
    });
    const withAbstention = selectWinner([first, rejected, agreement], 3);
    expect('votes' in withAbstention && withAbstention.votes).toBe(2);
    expect(selectWinner([first, rejected, rejected], 3)).toEqual({
      reason: 'no-consensus',
    });
    expect(selectWinner([rejected, rejected, rejected], 3)).toEqual({
      reason: 'none-valid',
    });

    const single = selectWinner([first], 1);
    expect('votes' in single && single.votes).toBe(1);
    expect(selectWinner([rejected], 1)).toEqual({ reason: 'none-valid' });
  });
  it('resolves a vote whose slots carry a text doc longer than an ordinary canonical field', () => {
    const long: ValidCompletion = {
      ...valid(0),
      patch: [{ op: 'text', id: 'e1', doc: longTextDoc('a') }],
      addedIds: [],
    };
    const win = selectWinner([long, valid(10), long], 3);
    expect('votes' in win && win.votes).toBe(2);
    expect('completion' in win && win.completion).toBe(long);
    expect(selectWinner([long, valid(10), valid(10)], 3)).toMatchObject({
      votes: 2,
    });
  });
  it('counts a slot that cannot be keyed as an abstention', () => {
    const unkeyable: ValidCompletion = {
      ...valid(10),
      patch: [{ op: 'set', id: 'e1', attrs: { x: Number.NaN }, unset: [] }],
    };
    expect(selectWinner([unkeyable, valid(10), valid(10)], 3)).toMatchObject({
      votes: 2,
    });
    expect(selectWinner([unkeyable, valid(10)], 3)).toEqual({
      reason: 'no-consensus',
    });
    expect(selectWinner([unkeyable, rejected], 3)).toEqual({
      reason: 'none-valid',
    });
  });
});
