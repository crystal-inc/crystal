import { afterEach, describe, expect, it } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import { renderWithDoc } from '../../_test-utils';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { useToolShortcuts } from '@/features/editor/core/hooks/useToolShortcuts';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';

function ShortcutHost() {
  useToolShortcuts();
  return <input aria-label='Layer name' />;
}

afterEach(() => {
  cleanup();
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('layer order shortcuts', () => {
  it.each([
    {
      key: '[',
      code: 'BracketLeft',
      primary: false,
      expected: ['b', 'a', 'c', 'd'],
    },
    {
      key: ']',
      code: 'BracketRight',
      primary: true,
      expected: ['a', 'c', 'b', 'd'],
    },
    {
      key: '[',
      code: 'BracketLeft',
      primary: true,
      expected: ['b', 'a', 'c', 'd'],
    },
  ])(
    'reorders with $key (primary modifier: $primary)',
    async ({ key, code, primary, expected }) => {
      const { doc } = await renderWithDoc(<ShortcutHost />, {
        setup(d) {
          const graph = d.getPages()[0]!.sceneGraph;
          attachSceneGraph(graph);
          for (const id of ['a', 'b', 'c', 'd'])
            graph.addNode({ ...createNode('rect'), id });
          useSelectionStore.setState({
            selection: createSceneSelection(nodeSceneTargets(['b'])),
          });
        },
      });
      fireEvent.keyDown(document.body, {
        key,
        code,
        metaKey: primary && isApplePlatform,
        ctrlKey: primary && !isApplePlatform,
      });
      await waitFor(() =>
        expect(doc.getPages()[0]!.sceneGraph.getRootIds()).toEqual(expected),
      );
    },
  );

  it('leaves bracket typing and IME composition to the focused text control', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
      setup(d) {
        const graph = d.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        for (const id of ['a', 'b', 'c'])
          graph.addNode({ ...createNode('rect'), id });
        useSelectionStore.setState({
          selection: createSceneSelection(nodeSceneTargets(['b'])),
        });
      },
    });
    const input = screen.getByRole('textbox', { name: 'Layer name' });
    input.focus();
    const typing = new KeyboardEvent('keydown', {
      key: ']',
      code: 'BracketRight',
      bubbles: true,
      cancelable: true,
    });
    fireEvent(input, typing);
    input.blur();
    const composition = new KeyboardEvent('keydown', {
      key: ']',
      code: 'BracketRight',
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    fireEvent(document.body, composition);
    await act(async () => {});
    expect(typing.defaultPrevented).toBe(false);
    expect(composition.defaultPrevented).toBe(false);
    expect(doc.getPages()[0]!.sceneGraph.getRootIds()).toEqual(['a', 'b', 'c']);
  });

  it('brings a root layer to the front with ] as one undoable action', async () => {
    const { doc } = await renderWithDoc(<ShortcutHost />, {
      setup(d) {
        const graph = d.getPages()[0]!.sceneGraph;
        attachSceneGraph(graph);
        for (const id of ['a', 'b', 'c', 'd']) {
          graph.addNode({
            ...createNode('rect', {
              transform: { x: 10, y: 20, width: 100, height: 50, rotation: 0 },
            }),
            id,
          });
        }
        useSelectionStore.setState({
          selection: createSceneSelection(nodeSceneTargets(['b'])),
        });
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const baseline = doc.undo.undoStackLength;
    fireEvent.keyDown(document.body, { key: ']', code: 'BracketRight' });
    await waitFor(() =>
      expect(graph.getRootIds()).toEqual(['a', 'c', 'd', 'b']),
    );
    expect(graph.getNode('b')!.components.transform).toMatchObject({
      x: 10,
      y: 20,
      width: 100,
      height: 50,
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });
});
