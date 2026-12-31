import { nodeSceneTarget } from '@repo/engine/scene';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const hoveredNodeId = () => {
  const target = useSelectionStore.getState().hoveredTarget;
  return target?.kind === 'node' ? target.nodeId : null;
};

describe('useToolStore tool change clears hover', () => {
  beforeEach(() => {
    useSelectionStore.setState({
      selection: createSceneSelection(),
      hoveredTarget: null,
      dropTargetFrameId: null,
      editingPathId: null,
    });
    useEditingStore.setState({
      nodeId: null,
      lastEntrySource: null,
      pendingTextCreationProperties: null,
      pendingTextEntrySelection: null,
    });
    useToolStore.setState({
      activeTool: 'move',
      activeSubTools: {
        move: 'move',
        frame: 'frame',
        shapes: 'rect',
        pen: 'pen',
      },
      pendingDrop: null,
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it('clears hoveredId when changing tool away from move', () => {
    useSelectionStore.getState().setHovered(nodeSceneTarget('node-a'));
    useToolStore.getState().setTool('frame');
    expect(hoveredNodeId()).toBeNull();
    expect(useToolStore.getState().activeTool).toBe('frame');
  });

  it('does not clear hoveredId when staying on move', () => {
    useSelectionStore.getState().setHovered(nodeSceneTarget('node-a'));
    useToolStore.getState().setTool('move');
    // No-op for activeTool, still 'move', and hover preserved.
    expect(hoveredNodeId()).toBe('node-a');
  });

  it('clears hoveredId via setSubTool when parent tool is not move', () => {
    useSelectionStore.getState().setHovered(nodeSceneTarget('node-a'));
    useToolStore.getState().setSubTool('shapes', 'ellipse');
    expect(hoveredNodeId()).toBeNull();
    expect(useToolStore.getState().activeTool).toBe('shapes');
    expect(useToolStore.getState().activeSubTools.shapes).toBe('ellipse');
  });

  it('exits active text editing exactly once before changing tool', () => {
    useEditingStore.setState({
      nodeId: 'text-a',
      lastEntrySource: 'user',
    });
    const exitEditing = vi
      .spyOn(useEditingStore.getState(), 'exitEditing')
      .mockImplementation(() => {
        useEditingStore.setState({ nodeId: null });
      });
    const exitEditingSilently = vi.spyOn(
      useEditingStore.getState(),
      'exitEditingSilently',
    );

    useToolStore.getState().setTool('frame');

    expect(exitEditing).toHaveBeenCalledTimes(1);
    expect(exitEditingSilently).not.toHaveBeenCalled();
    expect(useEditingStore.getState().nodeId).toBeNull();
    expect(useToolStore.getState().activeTool).toBe('frame');
  });

  it('exits active text editing exactly once before changing sub-tool', () => {
    useEditingStore.setState({
      nodeId: 'text-a',
      lastEntrySource: 'user',
    });
    const exitEditing = vi
      .spyOn(useEditingStore.getState(), 'exitEditing')
      .mockImplementation(() => {
        useEditingStore.setState({ nodeId: null });
      });
    const exitEditingSilently = vi.spyOn(
      useEditingStore.getState(),
      'exitEditingSilently',
    );

    useToolStore.getState().setSubTool('shapes', 'ellipse');

    expect(exitEditing).toHaveBeenCalledTimes(1);
    expect(exitEditingSilently).not.toHaveBeenCalled();
    expect(useEditingStore.getState().nodeId).toBeNull();
    expect(useToolStore.getState().activeTool).toBe('shapes');
    expect(useToolStore.getState().activeSubTools.shapes).toBe('ellipse');
  });

  it('silently clears a passively restored editing shell before changing tool', () => {
    useEditingStore.setState({
      nodeId: 'text-a',
      lastEntrySource: 'yjs',
    });
    const exitEditing = vi.spyOn(useEditingStore.getState(), 'exitEditing');
    const exitEditingSilently = vi
      .spyOn(useEditingStore.getState(), 'exitEditingSilently')
      .mockImplementation(() => {
        useEditingStore.setState({ nodeId: null, lastEntrySource: null });
      });

    useToolStore.getState().setTool('frame');

    expect(exitEditing).not.toHaveBeenCalled();
    expect(exitEditingSilently).toHaveBeenCalledTimes(1);
    expect(useEditingStore.getState().nodeId).toBeNull();
    expect(useToolStore.getState().activeTool).toBe('frame');
  });

  it('does not exit editing when the requested tool is already active', () => {
    useEditingStore.setState({
      nodeId: 'text-a',
      lastEntrySource: 'user',
    });
    useToolStore.setState({ activeTool: 'text' });
    const exitEditing = vi.spyOn(useEditingStore.getState(), 'exitEditing');

    useToolStore.getState().setTool('text');

    expect(exitEditing).not.toHaveBeenCalled();
    expect(useEditingStore.getState().nodeId).toBe('text-a');
  });

  it('clears a pending drop without exiting editing when the tool is unchanged', () => {
    useEditingStore.setState({
      nodeId: 'text-a',
      lastEntrySource: 'user',
    });
    useToolStore.setState({
      activeTool: 'text',
      pendingDrop: {
        kind: 'image',
        payload: {
          key: 'image-key',
          bytes: new Uint8Array([0]),
          width: 1,
          height: 1,
        },
      },
    });
    const exitEditing = vi.spyOn(useEditingStore.getState(), 'exitEditing');

    useToolStore.getState().setTool('text');

    expect(exitEditing).not.toHaveBeenCalled();
    expect(useEditingStore.getState().nodeId).toBe('text-a');
    expect(useToolStore.getState().pendingDrop).toBeNull();
  });

  it('clears a pending drop without exiting editing when the sub-tool is unchanged', () => {
    useEditingStore.setState({
      nodeId: 'text-a',
      lastEntrySource: 'user',
    });
    useToolStore.setState({
      activeTool: 'shapes',
      activeSubTools: {
        ...useToolStore.getState().activeSubTools,
        shapes: 'rect',
      },
      pendingDrop: {
        kind: 'image',
        payload: {
          key: 'image-key',
          bytes: new Uint8Array([0]),
          width: 1,
          height: 1,
        },
      },
    });
    const exitEditing = vi.spyOn(useEditingStore.getState(), 'exitEditing');

    useToolStore.getState().setSubTool('shapes', 'rect');

    expect(exitEditing).not.toHaveBeenCalled();
    expect(useEditingStore.getState().nodeId).toBe('text-a');
    expect(useToolStore.getState().pendingDrop).toBeNull();
  });
});
