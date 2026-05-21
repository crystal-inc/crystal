import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useDuplicateKeyboard } from '../../../../../src/features/editor/core/workspace/useDuplicateKeyboard';

describe('useDuplicateKeyboard', () => {
  it('preventDefault is called for Cmd+D even when no selection', () => {
    renderHook(() => useDuplicateKeyboard());
    const event = new KeyboardEvent('keydown', { key: 'd', metaKey: true, cancelable: true });
    const spy = vi.spyOn(event, 'preventDefault');
    window.dispatchEvent(event);
    expect(spy).toHaveBeenCalled();
  });
});
