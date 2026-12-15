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
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { renderWithDoc } from '../../_test-utils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { useSelectionShortcuts } from '@/features/editor/core/hooks/useSelectionShortcuts';
import { isApplePlatform } from '@/shared/utils/keyboard';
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

const META = isApplePlatform ? 'Meta' : 'Control';

afterEach(() => {
  cleanup();
  useSelectionStore.setState(selectionState());
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('keyboard shortcuts: selection navigation', () => {
  it('lets the focused input keep Cmd+A and then selects all root nodes after blur', async () => {
    const { user } = await renderWithDoc(<ShortcutHost />, {
      setup(doc) {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({ ...createTestNode('rect'), id: 'r1' });
        graph.addNode({ ...createTestNode('rect'), id: 'r2' });
      },
    });
    const input = screen.getByRole('textbox', { name: 'outside-canvas' });
    await user.click(input);
    expect(document.activeElement).toBe(input);
    await user.keyboard(`{${META}>}a{/${META}}`);
    expect(selectedNodeIds().size).toBe(0);

    input.blur();
    expect(document.activeElement).toBe(document.body);
    await user.keyboard(`{${META}>}a{/${META}}`);
    expect([...selectedNodeIds()].sort()).toEqual(['r1', 'r2']);
  });

  it('selects within the active frame by keyboard, leaves Escape to the canvas, then falls back to root across parents', async () => {
    const { user } = await renderWithDoc(<ShortcutHost />, {
      setup(doc) {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({ ...createTestNode('frame'), id: 'f1' });
        graph.addNode({ ...createTestNode('rect'), id: 'a' }, 'f1');
        graph.addNode({ ...createTestNode('rect'), id: 'b' }, 'f1');
        graph.addNode({ ...createTestNode('rect'), id: 'root-r' });
        useSelectionStore.setState(selectionState(['a']));
      },
    });
    await user.keyboard(`{${META}>}a{/${META}}`);
    expect([...selectedNodeIds()].sort()).toEqual(['a', 'b']);
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    act(() => document.body.dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(false);
    expect([...selectedNodeIds()].sort()).toEqual(['a', 'b']);

    act(() => useSelectionStore.setState(selectionState(['a', 'root-r'])));
    await user.keyboard(`{${META}>}a{/${META}}`);
    expect([...selectedNodeIds()].sort()).toEqual(['f1', 'root-r']);
  });

  it('cycles in both directions for a singleton and leaves a multiple selection alone', async () => {
    const { user } = await renderWithDoc(<ShortcutHost />, {
      setup(doc) {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        for (const id of ['a', 'b', 'c'])
          graph.addNode({ ...createTestNode('rect'), id });
        useSelectionStore.setState(selectionState(['a']));
      },
    });
    await user.keyboard('{Tab}');
    expect([...selectedNodeIds()]).toEqual(['b']);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect([...selectedNodeIds()]).toEqual(['a']);
    for (const expected of ['b', 'c', 'a']) {
      await user.keyboard('{Tab}');
      expect([...selectedNodeIds()]).toEqual([expected]);
    }

    act(() => useSelectionStore.setState(selectionState(['a', 'b'])));
    await user.keyboard('{Tab}');
    expect([...selectedNodeIds()].sort()).toEqual(['a', 'b']);
  });
});

describe('keyboard shortcuts: hierarchy navigation (Enter / Shift+Enter)', () => {
  function press(key: 'Enter', shiftKey = false) {
    const event = new KeyboardEvent('keydown', {
      key,
      code: key,
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    act(() => document.body.dispatchEvent(event));
    return event;
  }

  async function hierarchyFixture() {
    return renderWithDoc(<ShortcutHost />, {
      setup(doc) {
        const graph = doc.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        graph.addNode({ ...createTestNode('frame'), id: 'f1' });
        graph.addNode({ ...createTestNode('frame'), id: 'inner' }, 'f1');
        graph.addNode({ ...createTestNode('rect'), id: 'leaf' }, 'inner');
        graph.addNode({ ...createTestNode('text'), id: 'label' }, 'f1');
        useSelectionStore.setState(selectionState(['f1']));
      },
    });
  }

  it('Enter selects the children and Shift+Enter walks back up to the parent', async () => {
    await hierarchyFixture();
    expect(press('Enter').defaultPrevented).toBe(true);
    expect([...selectedNodeIds()]).toEqual(['inner', 'label']);

    act(() => useSelectionStore.setState(selectionState(['inner'])));
    press('Enter');
    expect([...selectedNodeIds()]).toEqual(['leaf']);

    expect(press('Enter', true).defaultPrevented).toBe(true);
    expect([...selectedNodeIds()]).toEqual(['inner']);
    press('Enter', true);
    expect([...selectedNodeIds()]).toEqual(['f1']);
    // A top-level layer has no parent to climb to.
    expect(press('Enter', true).defaultPrevented).toBe(false);
    expect([...selectedNodeIds()]).toEqual(['f1']);
  });

  it('leaves Enter on a text layer or a leaf to the canvas', async () => {
    await hierarchyFixture();
    for (const id of ['label', 'leaf']) {
      act(() => useSelectionStore.setState(selectionState([id])));
      // Not consumed: the renderer's Enter still starts text editing.
      expect(press('Enter').defaultPrevented).toBe(false);
      expect([...selectedNodeIds()]).toEqual([id]);
    }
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
it('keeps native Tab focus on property controls but traverses canvas siblings', async () => {
  const { user } = await focusFixture();
  const button = screen.getByRole('button', { name: 'Per-side padding' });
  for (const [shift, label] of [
    [false, 'Padding top'],
    [true, 'Before property'],
  ] as const) {
    await user.click(button);
    expect(document.activeElement).toBe(button);
    await user.tab({ shift });
    expect([...selectedNodeIds()]).toEqual(['a']);
    expect(document.activeElement).toBe(
      screen.getByRole('textbox', { name: label }),
    );
  }
  for (const control of [
    screen.getByRole('link', { name: 'Field help' }),
    screen.getByRole('checkbox', { name: 'Field enabled' }),
  ]) {
    await user.click(control);
    expect(document.activeElement).toBe(control);
    await user.tab();
    expect([...selectedNodeIds()]).toEqual(['a']);
    expect(document.activeElement).not.toBe(control);
  }

  // The Tab focus rule does not suppress other shortcuts for the same button.
  await user.click(button);
  expect(document.activeElement).toBe(button);
  await user.keyboard(`{${META}>}a{/${META}}`);
  expect([...selectedNodeIds()]).toEqual(['a', 'b']);

  act(() => useSelectionStore.setState(selectionState(['a'])));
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
