import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithDoc } from '../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { attachSceneGraph, useSceneStore } from '@/features/editor/core/stores/scene';
import { useSelectionShortcuts } from '@/features/editor/core/hooks/useSelectionShortcuts';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { createNode } from '@repo/engine/nodes';

function ShortcutHost() {
  const doc = useWorkspaceDoc();
  useSelectionShortcuts(doc);
  return <input aria-label='outside-canvas' />;
}

// `keyboard.ts` resolves `isMac` from `navigator.platform` at module load.
const META = navigator.platform.startsWith('Mac') ? 'Meta' : 'Control';

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selectedIds: new Set() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('keyboard shortcuts: selection navigation', () => {
  it('Cmd+A with no selection selects all root-level nodes', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'r1' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'r2' });
      },
    });

    const user = userEvent.setup();
    await user.keyboard(`{${META}>}a{/${META}}`);

    const selected = useSelectionStore.getState().selectedIds;
    expect([...selected].sort()).toEqual(['r1', 'r2']);
  });

  it("Cmd+A inside a frame selects all of that frame's children", async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('frame'), id: 'f1' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'a' }, 'f1');
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'b' }, 'f1');
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'root-r' });
        useSelectionStore.setState({ selectedIds: new Set(['a']) });
      },
    });

    const user = userEvent.setup();
    await user.keyboard(`{${META}>}a{/${META}}`);

    const selected = useSelectionStore.getState().selectedIds;
    expect([...selected].sort()).toEqual(['a', 'b']);
  });

  it('Cmd+A falls back to root when the selection crosses parents', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('frame'), id: 'f1' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'a' }, 'f1');
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'root-r' });
        useSelectionStore.setState({ selectedIds: new Set(['a', 'root-r']) });
      },
    });

    const user = userEvent.setup();
    await user.keyboard(`{${META}>}a{/${META}}`);

    const selected = useSelectionStore.getState().selectedIds;
    expect([...selected].sort()).toEqual(['f1', 'root-r']);
  });

  it('Tab cycles to next sibling on single selection', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'a' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'b' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'c' });
        useSelectionStore.setState({ selectedIds: new Set(['a']) });
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Tab}');
    expect([...useSelectionStore.getState().selectedIds]).toEqual(['b']);

    await user.keyboard('{Tab}');
    expect([...useSelectionStore.getState().selectedIds]).toEqual(['c']);

    await user.keyboard('{Tab}');
    // Wraps.
    expect([...useSelectionStore.getState().selectedIds]).toEqual(['a']);
  });

  it('Shift+Tab cycles to previous sibling', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'a' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'b' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'c' });
        useSelectionStore.setState({ selectedIds: new Set(['b']) });
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect([...useSelectionStore.getState().selectedIds]).toEqual(['a']);
  });

  it('Tab is ignored when multiple nodes are selected', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'a' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'b' });
        useSelectionStore.setState({ selectedIds: new Set(['a', 'b']) });
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Tab}');
    expect([...useSelectionStore.getState().selectedIds].sort()).toEqual(['a', 'b']);
  });

  it('Esc selects the unique parent of the current selection', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('frame'), id: 'f1' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'a' }, 'f1');
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'b' }, 'f1');
        useSelectionStore.setState({ selectedIds: new Set(['a', 'b']) });
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Escape}');
    expect([...useSelectionStore.getState().selectedIds]).toEqual(['f1']);
  });

  it('Esc clears the selection when at root', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'r1' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'r2' });
        useSelectionStore.setState({ selectedIds: new Set(['r1', 'r2']) });
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Escape}');
    expect(useSelectionStore.getState().selectedIds.size).toBe(0);
  });

  it('Cmd+A is ignored while focus is in an input', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'r1' });
        page.sceneGraph.addNode({ ...createNode('rect'), id: 'r2' });
      },
    });

    const user = userEvent.setup();
    const input = document.querySelector('input[aria-label="outside-canvas"]') as HTMLInputElement;
    await user.click(input);
    await user.keyboard(`{${META}>}a{/${META}}`);

    expect(useSelectionStore.getState().selectedIds.size).toBe(0);
  });
});
