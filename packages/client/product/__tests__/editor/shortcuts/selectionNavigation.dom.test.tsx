import { SpatialMirrorDom } from '@/features/editor/core/accessibility/SpatialMirrorDom';
import { Layers } from '@/features/editor/ui/layers';
import { LayersRow } from '@/features/editor/ui/layers/components/Row';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { LayoutSection } from '@/features/editor/ui/properties/sections/LayoutSection';
import { setValueSource } from '@/features/editor/core/operations/values/setValueSource';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { PropertyPanelSelectionHarness } from '../../_sceneTargetTestUtils';
import { addTestSet } from '../../_tokenTestUtils';
import { nodeSceneTarget, nodeSceneTargets } from '@repo/engine/scene';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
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

function FocusedControls() {
  useSelectionShortcuts();
  return (
    <>
      <input aria-label='Before property' />
      <button type='button'>Per-side padding</button>
      <input aria-label='Padding top' />
      <a href='#field'>Field help</a>
      <input type='checkbox' aria-label='Field enabled' />
      <canvas tabIndex={0} aria-label='Canvas input' />
    </>
  );
}
async function focusFixture() {
  return renderWithDoc(<FocusedControls />, {
    setup(doc) {
      const graph = doc.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      graph.addNode({ ...createTestNode('rect'), id: 'a' });
      graph.addNode({ ...createTestNode('rect'), id: 'b' });
      useSelectionStore.setState(selectionState(['a']));
    },
  });
}
it.each([false, true])(
  'Tab from focused property button retains canvas selection, backwards=%s',
  async (backwards) => {
    const { user } = await focusFixture();
    const button = screen.getByRole('button', { name: 'Per-side padding' });
    await user.click(button);
    expect(document.activeElement).toBe(button);
    await user.tab({ shift: backwards });
    expect([...selectedNodeIds()]).toEqual(['a']);
    expect(document.activeElement).toBe(
      screen.getByRole('textbox', {
        name: backwards ? 'Before property' : 'Padding top',
      }),
    );
  },
);
it.each(['link', 'checkbox'])(
  'Tab from focused %s retains canvas selection',
  async (role) => {
    const { user } = await focusFixture();
    const control =
      role === 'link'
        ? screen.getByRole('link', { name: 'Field help' })
        : screen.getByRole('checkbox', { name: 'Field enabled' });
    await user.click(control);
    expect(document.activeElement).toBe(control);
    await user.tab();
    expect([...selectedNodeIds()]).toEqual(['a']);
    expect(document.activeElement).not.toBe(control);
  },
);
it('focused Canvas retains sibling Tab navigation', async () => {
  const { user } = await focusFixture();
  const canvas = screen.getByLabelText('Canvas input');
  await user.click(canvas);
  expect(document.activeElement).toBe(canvas);
  await user.keyboard('{Tab}');
  expect([...selectedNodeIds()]).toEqual(['b']);
});

function BoundPaddingControls() {
  useSelectionShortcuts();
  return (
    <PropertyPanelSelectionHarness ids={['frame']} component={LayoutSection} />
  );
}
it('actual bound Padding top receives native Tab, literal44 detaches and one Undo restores binding', async () => {
  const { doc, user, unmount } = await renderWithDoc(<BoundPaddingControls />, {
    async setup(d) {
      const page = d.getPages()[0]!;
      const graph = page.sceneGraph;
      attachSceneGraph(graph);
      useActivePageStore.getState().setActivePageId(page.id);
      graph.addNode({
        ...createTestNode('frame', {
          children: {
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              padding: { top: 10, right: 10, bottom: 10, left: 10 },
            },
          },
        }),
        id: 'frame',
      });
      graph.addNode({ ...createTestNode('rect'), id: 'other' });
      addTestSet(d.tokenStore, {
        id: 'core',
        name: 'Core',
        tokens: {
          'padding.sm': {
            name: 'padding.sm',
            type: 'spacing',
            value: { type: 'spacing', source: '10' },
          },
        },
      });
      const result = await setValueSource(
        {
          nodeId: 'frame',
          target: { kind: 'layout', field: 'paddingTop' },
          text: '{padding.sm}',
        },
        { doc: d, page, graph },
      );
      expect(result.ok).toBe(true);
      useSelectionStore.setState(selectionState(['frame']));
    },
  });
  try {
    await user.click(screen.getByRole('button', { name: 'Per-side padding' }));
    const input = screen.getByRole<HTMLInputElement>('textbox', {
      name: 'Padding top',
    });
    expect(input.value).toBe('10');
    expect(
      screen
        .getByRole('button', { name: 'Token binding: Padding top' })
        .getAttribute('value'),
    ).toBe('padding.sm');
    for (let step = 0; step < 40 && document.activeElement !== input; step++)
      await user.tab({ shift: true });
    expect([...selectedNodeIds()]).toEqual(['frame']);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('{padding.sm}');
    expect(
      screen.queryByRole('button', { name: 'Token binding: Padding top' }),
    ).toBeNull();
    doc.undo.stopCapturing();
    const before = doc.undo.undoStackLength;
    await user.keyboard(`{${META}>}a{/${META}}44{Enter}`);
    const node = () => doc.getPages()[0]!.sceneGraph.getNode('frame')!;
    await waitFor(() =>
      expect(node().components.children?.flexLayout?.padding.top).toBe(44),
    );
    expect(
      node().components.valueSources?.sources['layout:paddingTop'],
    ).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(before + 1);
    await doc.undo.undoAsync();
    await waitFor(() =>
      expect(node().components.children?.flexLayout?.padding.top).toBe(10),
    );
    expect(
      node().components.valueSources?.sources['layout:paddingTop'],
    ).toMatchObject({ source: '{padding.sm}' });
  } finally {
    unmount();
    await doc.destroy();
  }
});

it('real public Canvas mirror keeps sibling traversal when its root owns keyboard focus', async () => {
  const { user, container } = await focusFixture();
  const mirror = new SpatialMirrorDom(container);
  mirror.upsert({
    id: 'a',
    parentId: null,
    name: 'Scene a',
    role: 'img',
    hidden: false,
    disabled: false,
    selected: true,
    editing: false,
    textEditable: false,
    clipsChildren: false,
    localTransform: { x: 0, y: 0, width: 50, height: 30, rotation: 0 },
  });
  mirror.setContextualControls([
    {
      key: 'resize',
      ownerId: 'a',
      kind: 'resize-handle',
      role: 'button',
      name: 'Resize right',
      screenBounds: { x: 50, y: 0, width: 8, height: 8 },
    },
  ]);
  try {
    useSelectionStore.setState(selectionState());
    const root = screen.getByRole('main', { name: 'Canvas' });
    for (let step = 0; step < 20 && document.activeElement !== root; step++)
      await user.tab();
    expect(document.activeElement).toBe(root);
    expect(mirror.getElement('a')?.tabIndex).toBe(-1);
    expect(screen.getByRole('button', { name: 'Resize right' }).tabIndex).toBe(
      -1,
    );
    useSelectionStore.setState(selectionState(['a']));
    await user.keyboard('{Tab}');
    expect([...selectedNodeIds()]).toEqual(['b']);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect([...selectedNodeIds()]).toEqual(['a']);
    expect(document.activeElement).toBe(root);
  } finally {
    mirror.destroy();
  }
});
function LayerFocusControls() {
  useSelectionShortcuts();
  const graph = useSceneStore((s) => s.graph);
  return (
    graph && (
      <Layers.Provider>
        {['a', 'b'].map((id) => (
          <LayersRow
            key={id}
            target={nodeSceneTarget(id)}
            node={graph.getNode(id)!}
            depth={0}
            hasChildren={false}
          />
        ))}
      </Layers.Provider>
    )
  );
}
it('real Layers treeitem retains Tab and Shift+Tab sibling selection', async () => {
  const { user } = await renderWithDoc(<LayerFocusControls />, {
    setup(doc) {
      const graph = doc.getPages()[0]!.sceneGraph;
      attachSceneGraph(graph);
      for (const id of ['a', 'b'])
        graph.addNode({ ...createTestNode('rect'), id, name: id });
    },
  });
  const row = screen.getByRole('treeitem', { name: 'a' });
  await user.click(row);
  expect(document.activeElement).toBe(row);
  await user.keyboard('{Tab}');
  expect([...selectedNodeIds()]).toEqual(['b']);
  await user.keyboard('{Shift>}{Tab}{/Shift}');
  expect([...selectedNodeIds()]).toEqual(['a']);
});
it('focused button keeps the existing non-Tab Cmd+A shortcut', async () => {
  const { user } = await focusFixture();
  await user.click(screen.getByRole('button', { name: 'Per-side padding' }));
  await user.keyboard(`{${META}>}a{/${META}}`);
  expect([...selectedNodeIds()]).toEqual(['a', 'b']);
});
