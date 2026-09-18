import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { nodeSceneTargets } from '@repo/engine/scene';
import { uniformValue } from '@repo/shared';
import { renderWithDoc } from '../../_test-utils';
import { CanvasAutocomplete } from '@/features/canvas-autocomplete/CanvasAutocomplete';
import { useSelectionShortcuts } from '@/features/editor/core/hooks/useSelectionShortcuts';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';

function Host() {
  useSelectionShortcuts();
  return (
    <>
      <CanvasAutocomplete />
      <input aria-label='Inspector value' />
    </>
  );
}
afterEach(() => {
  cleanup();
  setCurrentLocalScene(null);
  editorStorage.remove(EDITOR_STORAGE_KEYS.canvasAutocomplete);
});

async function setup(ids = ['a', 'b', 'c'], editedIds = ['a', 'b']) {
  const result = await renderWithDoc(<Host />, {
    setup(doc) {
      const page = doc.getPages()[0]!;
      useActivePageStore.getState().setActivePageId(page.id);
      attachSceneGraph(page.sceneGraph);
      useCanvasViewportSizeStore.getState().setSize(1000, 800);
      for (const [i, id] of ids.entries())
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: {
              x: i * 120,
              y: 0,
              width: 100,
              height: 80,
              rotation: 0,
            },
            cornerRadius: { cornerRadius: uniformValue(0) },
          }),
          id,
        });
    },
  });
  await result.user.selectOptions(
    screen.getByRole('combobox', { name: 'Canvas autocomplete' }),
    'local',
  );
  const page = result.doc.getPages()[0]!;
  for (const id of editedIds)
    await act(async () => {
      useSelectionStore.getState().setSelection(nodeSceneTargets([id]));
      await runWorkspaceAction(result.doc, 'Set radius', (mutation) => {
        mutation.scene(page.id).updateComponent(id, 'cornerRadius', {
          cornerRadius: uniformValue(12),
        });
      });
    });
  await screen.findByRole('button', { name: /Apply.*corner radius/i });
  return { ...result, page };
}

describe('canvas autocomplete controls', () => {
  it.each(['group', 'selection'] as const)(
    'Suggest works for a %s and continues through its members with Tab',
    async (kind) => {
      const result = await renderWithDoc(<Host />, {
        setup(doc) {
          const page = doc.getPages()[0]!;
          useActivePageStore.getState().setActivePageId(page.id);
          attachSceneGraph(page.sceneGraph);
          useCanvasViewportSizeStore.getState().setSize(1000, 800);
          if (kind === 'group')
            page.sceneGraph.addNode({
              ...createNode('group'),
              id: 'group',
              name: 'Cards',
            });
          for (const [i, id] of ['a', 'b', 'reference'].entries()) {
            page.sceneGraph.addNode(
              {
                ...createNode('rect', {
                  transform: {
                    x: i * 140,
                    y: 0,
                    width: 100,
                    height: 80,
                    rotation: 0,
                  },
                  cornerRadius: {
                    cornerRadius: uniformValue(id === 'reference' ? 16 : 0),
                  },
                }),
                id,
                name: `Card ${id}`,
              },
              kind === 'group' && id !== 'reference' ? 'group' : null,
            );
          }
        },
      });
      await result.user.selectOptions(
        screen.getByRole('combobox', { name: 'Canvas autocomplete' }),
        'local',
      );
      const selected = kind === 'group' ? ['group'] : ['a', 'b'];
      await act(() =>
        useSelectionStore.getState().setSelection(nodeSceneTargets(selected)),
      );
      await result.user.click(screen.getByRole('button', { name: 'Suggest' }));
      const page = result.doc.getPages()[0]!;
      for (const id of ['a', 'b']) {
        await screen.findByRole('button', {
          name: /Apply.*corner radius to 16/i,
        });
        await result.user.keyboard('{Tab}');
        await waitFor(() =>
          expect(
            page.sceneGraph.getNode(id)?.components.cornerRadius?.cornerRadius,
          ).toEqual(uniformValue(16)),
        );
      }
      expect([
        ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
      ]).toEqual(selected);
      await act(() => result.doc.undo.undoAsync());
      expect(
        page.sceneGraph.getNode('b')?.components.cornerRadius?.cornerRadius,
      ).toEqual(uniformValue(0));
      expect(
        page.sceneGraph.getNode('a')?.components.cornerRadius?.cornerRadius,
      ).toEqual(uniformValue(16));
    },
  );
  it('continues one radius edit with three Tabs and keeps each acceptance independently undoable', async () => {
    const { user, doc, page } = await setup(['a', 'b', 'c', 'd'], ['a']);
    (document.activeElement as HTMLElement).blur();
    for (const id of ['b', 'c', 'd']) {
      await screen.findByRole('button', { name: /Apply.*corner radius/i });
      await user.keyboard('{Tab}');
      await waitFor(() =>
        expect(
          page.sceneGraph.getNode(id)?.components.cornerRadius?.cornerRadius,
        ).toEqual(uniformValue(12)),
      );
    }
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['a']);
    expect(
      screen.queryByRole('button', { name: /Apply.*corner radius/i }),
    ).toBeNull();
    for (const id of ['d', 'c', 'b']) {
      await act(() => doc.undo.undoAsync());
      expect(
        page.sceneGraph.getNode(id)?.components.cornerRadius?.cornerRadius,
      ).toEqual(uniformValue(0));
    }
  });
  it('offers a new element a workspace radius after its creation gesture settles', async () => {
    const result = await renderWithDoc(<Host />, {
      setup(doc) {
        const page = doc.getPages()[0]!;
        useActivePageStore.getState().setActivePageId(page.id);
        attachSceneGraph(page.sceneGraph);
        useCanvasViewportSizeStore.getState().setSize(1000, 800);
        page.sceneGraph.addNode({
          ...createNode('rect', {
            cornerRadius: { cornerRadius: uniformValue(16) },
          }),
          id: 'reference',
          name: 'Existing card',
        });
      },
    });
    await result.user.selectOptions(
      screen.getByRole('combobox', { name: 'Canvas autocomplete' }),
      'local',
    );
    const page = result.doc.getPages()[0]!;
    await act(async () => {
      fireEvent.pointerDown(document.body);
      await runWorkspaceAction(result.doc, 'Draw rectangle', (mutation) =>
        mutation.scene(page.id).addNode({
          ...createNode('rect', {
            transform: { x: 300, y: 0, width: 180, height: 100, rotation: 0 },
            cornerRadius: { cornerRadius: uniformValue(0) },
          }),
          id: 'new-card',
          name: 'New card',
        }),
      );
      useSelectionStore.getState().setSelection(nodeSceneTargets(['new-card']));
      fireEvent.pointerUp(document.body);
    });
    const apply = await screen.findByRole('button', {
      name: /Apply.*corner radius to 16/i,
    });
    await result.user.click(apply);
    await waitFor(() =>
      expect(
        page.sceneGraph.getNode('new-card')?.components.cornerRadius
          ?.cornerRadius,
      ).toEqual(uniformValue(16)),
    );
  });
  it('accepts with Tab on canvas and preserves selection; one Undo restores the target', async () => {
    const { user, doc, page } = await setup();
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('{Tab}');
    await waitFor(() =>
      expect(
        page.sceneGraph.getNode('c')?.components.cornerRadius?.cornerRadius,
      ).toEqual(uniformValue(12)),
    );
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['b']);
    await act(() => doc.undo.undoAsync());
    expect(
      page.sceneGraph.getNode('c')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
  });

  it('dismisses with Escape without editing and keeps Tab normal afterward', async () => {
    const { user, page } = await setup();
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('{Escape}');
    expect(
      screen.queryByRole('button', { name: /Apply.*corner radius/i }),
    ).toBeNull();
    expect(
      page.sceneGraph.getNode('c')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
    await user.keyboard('{Tab}');
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['c']);
  });

  it('leaves typing focus alone and offers an explicit click to accept', async () => {
    const { user, page } = await setup();
    // Focusing a field must not make Tab apply a canvas operation.
    act(() => screen.getByRole('textbox', { name: 'Inspector value' }).focus());
    await user.keyboard('{Tab}');
    expect(
      page.sceneGraph.getNode('c')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
    await user.click(
      screen.getByRole('button', { name: /Apply.*corner radius/i }),
    );
    await waitFor(() =>
      expect(
        page.sceneGraph.getNode('c')?.components.cornerRadius?.cornerRadius,
      ).toEqual(uniformValue(12)),
    );
  });
  it('shows the whole queue, applies one with Tab and the rest with Shift+Tab in one Undo', async () => {
    const { user, doc, page } = await setup(['a', 'b', 'c', 'd'], ['a']);
    (document.activeElement as HTMLElement).blur();
    expect(
      screen.getByRole('list', { name: 'Suggestions' }).children,
    ).toHaveLength(3);
    await user.keyboard('{Tab}');
    await waitFor(() =>
      expect(
        page.sceneGraph.getNode('b')?.components.cornerRadius?.cornerRadius,
      ).toEqual(uniformValue(12)),
    );
    expect(
      screen.getByRole('list', { name: 'Suggestions' }).children,
    ).toHaveLength(2);
    expect(
      page.sceneGraph.getNode('c')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    await waitFor(() =>
      expect(
        page.sceneGraph.getNode('d')?.components.cornerRadius?.cornerRadius,
      ).toEqual(uniformValue(12)),
    );
    expect(
      page.sceneGraph.getNode('c')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(12));
    expect([
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ]).toEqual(['a']);
    await act(() => doc.undo.undoAsync());
    for (const id of ['c', 'd'])
      expect(
        page.sceneGraph.getNode(id)?.components.cornerRadius?.cornerRadius,
      ).toEqual(uniformValue(0));
    expect(
      page.sceneGraph.getNode('b')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(12));
  });
});

it('chains three Tab insertions immediately, stops with Escape and undoes each insertion separately', async () => {
  let local: LocalScene | undefined;
  const { doc, user } = await renderWithDoc(<Host />, {
    setup(doc) {
      const page = doc.getPages()[0]!;
      useActivePageStore.getState().setActivePageId(page.id);
      attachSceneGraph(page.sceneGraph);
      useCanvasViewportSizeStore.getState().setSize(1000, 800);
      for (const [id, x, width] of [
        ['first', 0, 100],
        ['second', 124, 140],
      ] as const) {
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x, y: 0, width, height: 80, rotation: 0 },
          }),
          id,
        });
      }
      local = new LocalScene(page.sceneGraph);
      setCurrentLocalScene(local);
      useSelectionStore.getState().setSelection(nodeSceneTargets(['second']));
    },
  });
  const page = doc.getPages()[0]!;
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Canvas autocomplete' }),
    'local',
  );
  await user.click(screen.getByRole('button', { name: 'Suggest' }));
  await screen.findByRole('button', { name: 'Apply: Add next column item' });
  expect(local?.size().ghosts).toBe(1);
  expect(page.sceneGraph.getRootIds()).toHaveLength(2);
  (document.activeElement as HTMLElement).blur();
  await user.keyboard('{Tab}{Tab}{Tab}');
  await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(5));
  expect(
    page.sceneGraph
      .getRootIds()
      .map((id) => page.sceneGraph.getNode(id)!.components.transform.x)
      .sort((a, b) => a - b),
  ).toEqual([0, 124, 288, 452, 616]);
  expect(local?.size().ghosts).toBe(1);
  await user.keyboard('{Escape}');
  expect(local?.isEmpty()).toBe(true);
  expect(page.sceneGraph.getRootIds()).toHaveLength(5);
  await act(async () => {
    await doc.undo.undoAsync();
  });
  expect(page.sceneGraph.getRootIds()).toHaveLength(4);
  await act(async () => {
    await doc.undo.undoAsync();
    await doc.undo.undoAsync();
  });
  expect(page.sceneGraph.getRootIds()).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: 'Suggest' }));
  await screen.findByRole('button', { name: 'Apply: Add next column item' });
  (document.activeElement as HTMLElement).blur();
  await user.keyboard('{Escape}');
  expect(local?.isEmpty()).toBe(true);
  expect(page.sceneGraph.getRootIds()).toHaveLength(2);
});
