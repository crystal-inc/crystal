/**
 * Hook-wiring tests for `useViewStack` — the derived API surface
 * (`current` / `depth` / `canPop` / `direction`) and handler memoization.
 * Uses `renderHook`, so it runs in the jsdom project (`.dom.test.tsx`).
 * The pure transition logic is covered in `useViewStack.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';

import { useViewStack, type ViewStackItem } from '@/shared/components/ViewStack';

const ROOT: ViewStackItem = { key: 'root', title: 'Root' };

describe('useViewStack', () => {
  it('starts at depth 1 with the root as current, cannot pop', () => {
    const { result } = renderHook(() => useViewStack(ROOT));

    expect(result.current.depth).toBe(1);
    expect(result.current.stack).toEqual([ROOT]);
    expect(result.current.current).toEqual(ROOT);
    expect(result.current.canPop).toBe(false);
  });

  it('push makes the pushed view current and exposes canPop', () => {
    const { result } = renderHook(() => useViewStack(ROOT));
    const edit: ViewStackItem = { key: 'edit', title: 'Edit' };

    act(() => result.current.push(edit));

    expect(result.current.depth).toBe(2);
    expect(result.current.current).toEqual(edit);
    expect(result.current.canPop).toBe(true);
    expect(result.current.direction).toBe(1);
  });

  it('pop restores the previous current and clears canPop at root', () => {
    const { result } = renderHook(() => useViewStack(ROOT));

    act(() => result.current.push({ key: 'edit' }));
    act(() => result.current.pop());

    expect(result.current.depth).toBe(1);
    expect(result.current.current).toEqual(ROOT);
    expect(result.current.canPop).toBe(false);
    expect(result.current.direction).toBe(-1);
  });

  it('pop at depth 1 is a no-op', () => {
    const { result } = renderHook(() => useViewStack(ROOT));

    act(() => result.current.pop());

    expect(result.current.depth).toBe(1);
    expect(result.current.current).toEqual(ROOT);
  });

  it('reset collapses to a single new root', () => {
    const { result } = renderHook(() => useViewStack(ROOT));

    act(() => result.current.push({ key: 'a' }));
    act(() => result.current.push({ key: 'b' }));

    const fresh: ViewStackItem = { key: 'fresh', title: 'Fresh' };
    act(() => result.current.reset(fresh));

    expect(result.current.depth).toBe(1);
    expect(result.current.current).toEqual(fresh);
    expect(result.current.canPop).toBe(false);
  });

  it('keeps handler identities stable across renders', () => {
    const { result, rerender } = renderHook(() => useViewStack(ROOT));

    const first = {
      push: result.current.push,
      pop: result.current.pop,
      reset: result.current.reset,
    };

    act(() => result.current.push({ key: 'x' }));
    rerender();

    expect(result.current.push).toBe(first.push);
    expect(result.current.pop).toBe(first.pop);
    expect(result.current.reset).toBe(first.reset);
  });
});
