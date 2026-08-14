import { nodeSceneTargets } from '@repo/engine/scene';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithDoc } from '../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionShortcuts } from '@/features/editor/core/hooks/useSelectionShortcuts';
import { createTestNode } from '@repo/engine/testing';
import {
  createSceneSelection,
  sceneSelectionNodeIds,
} from '@/features/editor/core/selection/sceneSelection';

const selectionState = (ids: Iterable<string> = []) => ({
  selection: createSceneSelection(nodeSceneTargets(ids)),
});

const selectedNodeIds = () =>
  sceneSelectionNodeIds(useSelectionStore.getState().selection);

function ShortcutHost() {
  useSelectionShortcuts();
  return <input aria-label='outside-canvas' />;
}

// `keyboard.ts` resolves `isMac` from `navigator.platform` at module load.
const META = navigator.platform.startsWith('Mac') ? 'Meta' : 'Control';

afterEach(() => {
  cleanup();
  useSelectionStore.setState(selectionState());
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('keyboard shortcuts: selection navigation', () => {
  it('Cmd+A with no selection selects all root-level nodes', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'r1' });
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'r2' });
      },
    });

    const user = userEvent.setup();
    await user.keyboard(`{${META}>}a{/${META}}`);

    const selected = selectedNodeIds();
    expect([...selected].sort()).toEqual(['r1', 'r2']);
  });

  it("Cmd+A inside a frame selects all of that frame's children", async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createTestNode('frame'), id: 'f1' });
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'a' }, 'f1');
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'b' }, 'f1');
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'root-r' });
        useSelectionStore.setState(selectionState(['a']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard(`{${META}>}a{/${META}}`);

    const selected = selectedNodeIds();
    expect([...selected].sort()).toEqual(['a', 'b']);
  });

  it('Cmd+A falls back to root when the selection crosses parents', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createTestNode('frame'), id: 'f1' });
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'a' }, 'f1');
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'root-r' });
        useSelectionStore.setState(selectionState(['a', 'root-r']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard(`{${META}>}a{/${META}}`);

    const selected = selectedNodeIds();
    expect([...selected].sort()).toEqual(['f1', 'root-r']);
  });

  it('Tab cycles to next sibling on single selection', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'a' });
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'b' });
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'c' });
        useSelectionStore.setState(selectionState(['a']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Tab}');
    expect([...selectedNodeIds()]).toEqual(['b']);

    await user.keyboard('{Tab}');
    expect([...selectedNodeIds()]).toEqual(['c']);

    await user.keyboard('{Tab}');
    // Wraps.
    expect([...selectedNodeIds()]).toEqual(['a']);
  });

  it('Shift+Tab cycles to previous sibling', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'a' });
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'b' });
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'c' });
        useSelectionStore.setState(selectionState(['b']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect([...selectedNodeIds()]).toEqual(['a']);
  });

  it('Tab is ignored when multiple nodes are selected', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'a' });
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'b' });
        useSelectionStore.setState(selectionState(['a', 'b']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Tab}');
    expect([...selectedNodeIds()].sort()).toEqual(['a', 'b']);
  });

  it('Escape leaves selection ownership to the canvas interaction layer', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createTestNode('frame'), id: 'f1' });
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'a' }, 'f1');
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'b' }, 'f1');
        useSelectionStore.setState(selectionState(['a', 'b']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Escape}');
    expect([...selectedNodeIds()].sort()).toEqual(['a', 'b']);
  });

  it('Cmd+A is ignored while focus is in an input', async () => {
    await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'r1' });
        page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'r2' });
      },
    });

    const user = userEvent.setup();
    const input = document.querySelector(
      'input[aria-label="outside-canvas"]',
    ) as HTMLInputElement;
    await user.click(input);
    await user.keyboard(`{${META}>}a{/${META}}`);

    expect(selectedNodeIds().size).toBe(0);
  });
});
