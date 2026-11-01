import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { nextZoomLevel } from '@repo/engine/geometry';
import { useZoomKeyboard } from '@/features/editor/core/hooks/useZoomKeyboard';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

describe('useZoomKeyboard', () => {
  beforeEach(() => {
    useViewportStore.getState().resetViewport();
    useCanvasViewportSizeStore.getState().setSize(800, 600);
  });

  afterEach(() => {
    cleanup();
    useViewportStore.getState().resetViewport();
    useCanvasViewportSizeStore.getState().setSize(0, 0);
  });

  it('prevents browser zoom and advances one discrete level for modifier zoom', () => {
    useViewportStore.getState().setViewport({ x: 120, y: 80, scale: 1.25 });
    renderHook(() => useZoomKeyboard());
    const event = new KeyboardEvent('keydown', {
      key: '+',
      ctrlKey: true,
      cancelable: true,
    });

    act(() => window.dispatchEvent(event));

    expect(event.defaultPrevented).toBe(true);
    expect(useViewportStore.getState().scale).toBe(nextZoomLevel(1.25, 1));
  });

  it('ignores bare zoom keys while typing in an input', () => {
    useViewportStore.getState().setViewport({ x: 120, y: 80, scale: 1.25 });
    renderHook(() => useZoomKeyboard());
    const input = document.createElement('input');
    document.body.append(input);
    const event = new KeyboardEvent('keydown', {
      key: '+',
      bubbles: true,
      cancelable: true,
    });

    act(() => input.dispatchEvent(event));

    expect(event.defaultPrevented).toBe(false);
    expect(useViewportStore.getState().scale).toBe(1.25);
    input.remove();
  });

  it('yields modifier zoom to a focused input even when the key is retargeted', () => {
    useViewportStore.getState().setViewport({ x: 120, y: 80, scale: 1.25 });
    renderHook(() => useZoomKeyboard());
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    try {
      const event = new KeyboardEvent('keydown', {
        key: '+',
        ctrlKey: true,
        cancelable: true,
      });
      act(() => window.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
      expect(useViewportStore.getState().scale).toBe(1.25);
    } finally {
      input.remove();
    }
  });

  it('advances one discrete level per rapid key press', () => {
    useViewportStore.getState().setViewport({ x: 120, y: 80, scale: 1.25 });
    renderHook(() => useZoomKeyboard());

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }));
    });

    expect(useViewportStore.getState().scale).toBe(
      nextZoomLevel(nextZoomLevel(nextZoomLevel(1.25, 1), 1), 1),
    );
  });
});
