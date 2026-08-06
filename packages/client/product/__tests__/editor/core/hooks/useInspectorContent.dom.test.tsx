import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useInspectorContent } from '@/features/editor/core/hooks/useInspectorContent';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useToolStore } from '@/features/editor/core/stores/tools';

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selectedIds: new Set(), editingPathId: null });
  useToolStore.setState({ activeTool: 'move' });
});

describe('useInspectorContent', () => {
  it('shows frame presets while the frame tool is active even with a selection', () => {
    useSelectionStore.setState({ selectedIds: new Set(['node-1']) });
    useToolStore.setState({ activeTool: 'frame' });

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('frame-presets');
  });

  it('keeps the path editor ahead of the frame tool', () => {
    useSelectionStore.setState({ editingPathId: 'path-1' });
    useToolStore.setState({ activeTool: 'frame' });

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('path');
  });

  it('shows the selection inspector for a selection under the move tool', () => {
    useSelectionStore.setState({ selectedIds: new Set(['node-1']) });

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('selection');
  });

  it('falls back to the document view with nothing selected', () => {
    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('default');
  });
});
