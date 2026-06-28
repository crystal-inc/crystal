/**
 * Property-based invariants for the ViewStack navigation model.
 *
 * The stack is a tiny push/pop/reset machine. The properties below must hold
 * after ANY random sequence of operations:
 *
 *   - depth is never below 1 (the root view always survives)
 *   - the last element of `stack` is the "current" view
 *   - a `pop` at depth 1 never removes the root (and bails out by identity)
 *   - `reset` collapses to exactly one view
 *
 * Driven against the pure `viewStackReducer` — no React renderer needed.
 */

import { describe, expect } from 'vitest';
import { it, fc } from '@fast-check/vitest';

import {
  initViewStack,
  viewStackReducer,
  type ViewStackAction,
  type ViewStackItem,
  type ViewStackState,
} from '@/shared/components/ViewStack';

const arbItem: fc.Arbitrary<ViewStackItem> = fc
  .record({
    key: fc.string({ minLength: 1, maxLength: 8 }),
    title: fc.option(fc.string({ maxLength: 8 }), { nil: undefined }),
  })
  .map(({ key, title }) => (title === undefined ? { key } : { key, title }));

const arbAction: fc.Arbitrary<ViewStackAction> = fc.oneof(
  arbItem.map((item) => ({ type: 'push', item }) as const),
  fc.constant({ type: 'pop' } as const),
  arbItem.map((item) => ({ type: 'reset', item }) as const),
);

const ROOT: ViewStackItem = { key: 'root', title: 'Root' };

function run(actions: readonly ViewStackAction[]): ViewStackState {
  return actions.reduce(viewStackReducer, initViewStack(ROOT));
}

describe('viewStackReducer invariants', () => {
  it.prop([fc.array(arbAction, { maxLength: 40 })])(
    'depth stays >= 1 after every step',
    (actions) => {
      let state = initViewStack(ROOT);
      expect(state.stack.length).toBeGreaterThanOrEqual(1);

      for (const action of actions) {
        state = viewStackReducer(state, action);
        expect(state.stack.length).toBeGreaterThanOrEqual(1);
      }
    },
  );

  it.prop([fc.array(arbAction, { maxLength: 40 })])(
    'pop at depth 1 returns the same state reference (no-op)',
    (actions) => {
      const state = run(actions);
      if (state.stack.length === 1) {
        expect(viewStackReducer(state, { type: 'pop' })).toBe(state);
      } else {
        const popped = viewStackReducer(state, { type: 'pop' });
        expect(popped.stack.length).toBe(state.stack.length - 1);
      }
    },
  );

  it.prop([fc.array(arbAction, { maxLength: 40 })])(
    'reset always collapses to exactly one view',
    (actions) => {
      const state = run(actions);
      const after: ViewStackItem = { key: 'after-reset' };
      const reset = viewStackReducer(state, { type: 'reset', item: after });

      expect(reset.stack).toEqual([after]);
      expect(reset.stack.length).toBe(1);
      expect(reset.direction).toBe(-1);
    },
  );

  it.prop([fc.array(arbAction, { maxLength: 40 })])(
    'push always grows the stack by one and lands the item on top',
    (actions) => {
      const state = run(actions);
      const item: ViewStackItem = { key: 'pushed' };
      const pushed = viewStackReducer(state, { type: 'push', item });

      expect(pushed.stack.length).toBe(state.stack.length + 1);
      expect(pushed.stack[pushed.stack.length - 1]).toBe(item);
      expect(pushed.direction).toBe(1);
    },
  );
});
