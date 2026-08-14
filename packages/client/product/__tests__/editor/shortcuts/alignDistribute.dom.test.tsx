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
import { createNode } from '@repo/engine/nodes';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

const selectionState = (ids: Iterable<string> = []) => ({
  selection: createSceneSelection(nodeSceneTargets(ids)),
});

/** Bare host that just installs the shortcut listener. */
function ShortcutHost() {
  useSelectionShortcuts();
  return <input aria-label='outside-canvas' />;
}

// `keyboard.ts` resolves `isMac` from `navigator.platform` at module load. Use
// the corresponding userEvent meta key so the same suite passes on macOS,
// Linux CI, and Windows.
const META = navigator.platform.startsWith('Mac') ? 'Meta' : 'Control';

afterEach(() => {
  cleanup();
  useSelectionStore.setState(selectionState());
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('keyboard shortcuts: align/distribute', () => {
  it('Alt+A aligns selection to the bbox left edge', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 10, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'a',
        });
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'b',
        });
        useSelectionStore.setState(selectionState(['a', 'b']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Alt>}a{/Alt}');

    const page = doc.getPages()[0];
    expect(page.sceneGraph.getNode('a')!.components.transform.x).toBe(10);
    expect(page.sceneGraph.getNode('b')!.components.transform.x).toBe(10);
    expect(doc.undo.canUndo()).toBe(true);
  });

  it('Alt+D aligns selection to the bbox right edge', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'a',
        });
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 50, y: 0, width: 20, height: 10, rotation: 0 },
          }),
          id: 'b',
        });
        useSelectionStore.setState(selectionState(['a', 'b']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Alt>}d{/Alt}');

    const page = doc.getPages()[0];
    // bbox right = 70; a → 70 - 10 = 60; b → 70 - 20 = 50.
    expect(page.sceneGraph.getNode('a')!.components.transform.x).toBe(60);
    expect(page.sceneGraph.getNode('b')!.components.transform.x).toBe(50);
  });

  it('Alt+W aligns vertical start', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 0, y: 10, width: 10, height: 10, rotation: 0 },
          }),
          id: 'a',
        });
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 0, y: 100, width: 10, height: 10, rotation: 0 },
          }),
          id: 'b',
        });
        useSelectionStore.setState(selectionState(['a', 'b']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Alt>}w{/Alt}');
    const page = doc.getPages()[0];
    expect(page.sceneGraph.getNode('a')!.components.transform.y).toBe(10);
    expect(page.sceneGraph.getNode('b')!.components.transform.y).toBe(10);
  });

  it('Alt+Cmd+H distributes horizontally when ids.length >= 3', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'a',
        });
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 50, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'b',
        });
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'c',
        });
        useSelectionStore.setState(selectionState(['a', 'b', 'c']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard(`{${META}>}{Alt>}h{/Alt}{/${META}}`);

    const page = doc.getPages()[0];
    // Outer rects stay put.
    expect(page.sceneGraph.getNode('a')!.components.transform.x).toBe(0);
    expect(page.sceneGraph.getNode('c')!.components.transform.x).toBe(100);
  });

  it('Alt+Cmd+H is a no-op for 2-node selections', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 5, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'a',
        });
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 50, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'b',
        });
        useSelectionStore.setState(selectionState(['a', 'b']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard(`{${META}>}{Alt>}h{/Alt}{/${META}}`);

    const page = doc.getPages()[0];
    expect(page.sceneGraph.getNode('a')!.components.transform.x).toBe(5);
    expect(page.sceneGraph.getNode('b')!.components.transform.x).toBe(50);
  });

  it('does not fire alignment while typing in an input', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 5, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'a',
        });
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 50, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'b',
        });
        useSelectionStore.setState(selectionState(['a', 'b']));
      },
    });

    const user = userEvent.setup();
    const input = document.querySelector(
      'input[aria-label="outside-canvas"]',
    ) as HTMLInputElement;
    await user.click(input);
    await user.keyboard('{Alt>}a{/Alt}');

    const page = doc.getPages()[0];
    expect(page.sceneGraph.getNode('a')!.components.transform.x).toBe(5);
    expect(page.sceneGraph.getNode('b')!.components.transform.x).toBe(50);
  });

  it('alignment is a no-op for single selection', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
      setup: (d) => {
        const page = d.getPages()[0];
        attachSceneGraph(page.sceneGraph);
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 5, y: 0, width: 10, height: 10, rotation: 0 },
          }),
          id: 'a',
        });
        useSelectionStore.setState(selectionState(['a']));
      },
    });

    const user = userEvent.setup();
    await user.keyboard('{Alt>}a{/Alt}');

    const page = doc.getPages()[0];
    expect(page.sceneGraph.getNode('a')!.components.transform.x).toBe(5);
  });
});
