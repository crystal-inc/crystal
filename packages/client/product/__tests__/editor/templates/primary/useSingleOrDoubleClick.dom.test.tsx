import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSingleOrDoubleClick } from '@/features/editor/templates/primary/page-tabs/useSingleOrDoubleClick';

afterEach(() => {
  cleanup();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe('useSingleOrDoubleClick', () => {
  it('keeps the single action pending through a platform-length double-click interval', () => {
    vi.useFakeTimers();
    const onSingle = vi.fn();
    const onDouble = vi.fn();
    const { result } = renderHook(() =>
      useSingleOrDoubleClick(onSingle, onDouble),
    );

    act(() => result.current.onClick());
    act(() => vi.advanceTimersByTime(250));

    expect(onSingle).not.toHaveBeenCalled();

    act(() => result.current.onDoubleClick());

    expect(onSingle).not.toHaveBeenCalled();
    expect(onDouble).toHaveBeenCalledOnce();
  });
});
