import { nodeSceneTarget } from '@repo/engine/scene';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useInspectorContent } from '@/features/editor/core/hooks/useInspectorContent';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { useToolStore } from '@/features/editor/core/stores/tools';

/** Activates the frame family with one sub-tool, the way `setSubTool` does. */
function setFrameSubTool(subTool: string): void {
  useToolStore.setState({
    activeTool: 'frame',
    activeSubTools: {
      ...useToolStore.getState().activeSubTools,
      frame: subTool,
    },
  });
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    editingPathId: null,
  });
  useToolStore.setState({
    activeTool: 'move',
    // These cases mutate `activeSubTools`, so restore the store's seed —
    // otherwise a 'slice' sub-tool leaks into every later case in the file.
    activeSubTools: {
      move: 'move',
      frame: 'frame',
      shapes: 'rect',
      pen: 'pen',
    },
  });
});

describe('useInspectorContent', () => {
  it('shows frame presets while the frame tool is active even with a selection', () => {
    useSelectionStore.getState().select(nodeSceneTarget('node-1'));
    setFrameSubTool('frame');

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('frame-presets');
  });

  it('shows the selection inspector for the slice sub-tool with a selection', () => {
    useSelectionStore.getState().select(nodeSceneTarget('node-1'));
    setFrameSubTool('slice');

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('selection');
  });

  it('falls back to the document view for the slice sub-tool with nothing selected', () => {
    setFrameSubTool('slice');

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('default');
  });

  it('keeps the path editor ahead of the frame tool', () => {
    useSelectionStore.setState({ editingPathId: 'path-1' });
    setFrameSubTool('frame');

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('path');
  });

  it('shows the selection inspector for a selection under the move tool', () => {
    useSelectionStore.getState().select(nodeSceneTarget('node-1'));

    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('selection');
  });

  it('falls back to the document view with nothing selected', () => {
    const { result } = renderHook(() => useInspectorContent());

    expect(result.current).toBe('default');
  });
});
