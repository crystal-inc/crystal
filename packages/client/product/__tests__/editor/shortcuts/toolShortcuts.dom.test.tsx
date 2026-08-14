import { nodeSceneTarget } from '@repo/engine/scene';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useInspectorContent } from '@/features/editor/core/hooks/useInspectorContent';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { useToolStore } from '@/features/editor/core/stores/tools';

/**
 * Installs the global tool-shortcut listener and surfaces the inspector's
 * content decision as text, so a keystroke can be followed all the way through
 * to the panel the user ends up looking at.
 *
 * No `renderWithDoc` here, unlike this folder's other suites: tool shortcuts
 * read and write only the tool store, so a WorkspaceDoc would be dead weight.
 */
function ShortcutHost() {
  useToolShortcuts();
  const content = useInspectorContent();
  return <output>{content}</output>;
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({
    selection: createSceneSelection(),
    editingPathId: null,
  });
  useToolStore.setState({
    activeTool: 'move',
    activeSubTools: {
      move: 'move',
      frame: 'frame',
      shapes: 'rect',
      pen: 'pen',
    },
  });
});

describe('keyboard shortcuts: tool switching', () => {
  it('F selects the frame tool on its Frame sub-tool', async () => {
    render(<ShortcutHost />);

    const user = userEvent.setup();
    await user.keyboard('f');

    expect(useToolStore.getState().activeTool).toBe('frame');
    expect(useToolStore.getState().activeSubTools['frame']).toBe('frame');
  });

  it('S selects the frame tool on its Slice sub-tool', async () => {
    render(<ShortcutHost />);

    const user = userEvent.setup();
    await user.keyboard('s');

    expect(useToolStore.getState().activeTool).toBe('frame');
    expect(useToolStore.getState().activeSubTools['frame']).toBe('slice');
  });

  it('Shift+S selects the frame tool on its Section sub-tool', async () => {
    render(<ShortcutHost />);

    const user = userEvent.setup();
    await user.keyboard('{Shift>}s{/Shift}');

    expect(useToolStore.getState().activeTool).toBe('frame');
    expect(useToolStore.getState().activeSubTools['frame']).toBe('section');
  });

  it('F returns to the Frame sub-tool after S selected Slice', async () => {
    render(<ShortcutHost />);

    const user = userEvent.setup();
    await user.keyboard('s');
    await user.keyboard('f');

    expect(useToolStore.getState().activeTool).toBe('frame');
    expect(useToolStore.getState().activeSubTools['frame']).toBe('frame');
  });

  it('shows the frame presets after S then F, even with a node selected', async () => {
    useSelectionStore.getState().select(nodeSceneTarget('node-1'));
    render(<ShortcutHost />);

    const user = userEvent.setup();
    await user.keyboard('s');
    // Slice belongs to the frame family, so the inspector must stay on the
    // selected node's properties rather than offering frame sizes.
    expect(screen.getByText('selection')).toBeTruthy();

    await user.keyboard('f');

    expect(screen.getByText('frame-presets')).toBeTruthy();
  });
});
