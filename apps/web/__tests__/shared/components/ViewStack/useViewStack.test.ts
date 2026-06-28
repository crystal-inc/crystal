/**
 * Unit tests for the pure view-stack reducer (the core of `useViewStack`).
 * Pure transitions need no React renderer, so these run in the node project.
 * The hook wiring + handler memoization is covered separately in
 * `useViewStack.dom.test.tsx`.
 */

import { describe, expect, it } from 'vitest';

import {
  initViewStack,
  viewStackReducer,
  type ViewStackItem,
  type ViewStackState,
} from '@/shared/components/ViewStack';

const ROOT: ViewStackItem = { key: 'root', title: 'Root' };

const fresh = (): ViewStackState => initViewStack(ROOT);

describe('viewStackReducer', () => {
  it('starts at depth 1 with the root as the only view', () => {
    const state = fresh();
    expect(state.stack).toEqual([ROOT]);
    expect(state.stack.length).toBe(1);
  });

  it('push appends the view and sets direction forward', () => {
    const edit: ViewStackItem = { key: 'edit', title: 'Edit' };
    const next = viewStackReducer(fresh(), { type: 'push', item: edit });

    expect(next.stack).toEqual([ROOT, edit]);
    expect(next.stack[next.stack.length - 1]).toBe(edit);
    expect(next.direction).toBe(1);
  });

  it('pop drops the top view and sets direction back', () => {
    const edit: ViewStackItem = { key: 'edit' };
    const pushed = viewStackReducer(fresh(), { type: 'push', item: edit });
    const popped = viewStackReducer(pushed, { type: 'pop' });

    expect(popped.stack).toEqual([ROOT]);
    expect(popped.direction).toBe(-1);
  });

  it('pop at depth 1 is a no-op and returns the same reference', () => {
    const state = fresh();
    const next = viewStackReducer(state, { type: 'pop' });

    expect(next).toBe(state);
    expect(next.stack).toEqual([ROOT]);
  });

  it('reset replaces the whole stack with a single new root, direction back', () => {
    const a: ViewStackItem = { key: 'a' };
    const b: ViewStackItem = { key: 'b' };
    const deep = [
      { type: 'push' as const, item: a },
      { type: 'push' as const, item: b },
    ].reduce(viewStackReducer, fresh());
    expect(deep.stack.length).toBe(3);

    const fresh2: ViewStackItem = { key: 'fresh', title: 'Fresh' };
    const reset = viewStackReducer(deep, { type: 'reset', item: fresh2 });

    expect(reset.stack).toEqual([fresh2]);
    expect(reset.direction).toBe(-1);
  });

  it('supports deep push chains then pop', () => {
    const state = [
      { type: 'push' as const, item: { key: 'a' } },
      { type: 'push' as const, item: { key: 'b' } },
      { type: 'push' as const, item: { key: 'c' } },
    ].reduce(viewStackReducer, fresh());

    expect(state.stack.length).toBe(4);
    expect(state.stack[state.stack.length - 1].key).toBe('c');

    const popped = viewStackReducer(state, { type: 'pop' });
    expect(popped.stack[popped.stack.length - 1].key).toBe('b');
    expect(popped.stack.length).toBe(3);
  });
});
