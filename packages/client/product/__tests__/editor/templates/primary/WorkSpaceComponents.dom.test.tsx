import { afterEach, describe, expect, it } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createTestNode } from '@repo/engine/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkSpaceComponents } from '@/features/editor/templates/primary/WorkSpaceComponents';
import { renderWithProductData } from '../../../_test-utils';
import { useComponentFoldersStore } from '@/features/editor/core/stores/componentFolders';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createComponentFromSelection } from '@/features/editor/core/operations/interactive/createComponentFromSelection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { NodeId } from '@repo/engine/nodes';

afterEach(() => {
  cleanup();
  useComponentFoldersStore.setState({ byDocument: {} });
  useSelectionStore.getState().setSelection([]);
  Reflect.deleteProperty(document, 'elementFromPoint');
  localStorage.clear();
});

function addComponent(doc: WorkspaceDoc, name: string) {
  const graph = doc.getPages()[0]!.sceneGraph;
  const set = {
    ...createTestNode('frame', {
      componentSet: { defaultVariantId: '', variantAxes: [] },
    }),
    name,
  };
  graph.addNode(set);
  const variant = {
    ...createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: { clipContent: false },
    }),
    name: 'Default',
  };
  graph.addNode(variant, set.id);
  graph.updateComponent(set.id, 'componentSet', {
    defaultVariantId: variant.id,
  });
}

async function render(projectName: string | null = 'Website') {
  return renderWithProductData(
    <WorkSpaceComponents rootName='Design system' projectName={projectName} />,
    {
      setup: (doc) => {
        addComponent(doc, 'Buttons/Primary');
        addComponent(doc, 'Buttons/Ghost');
        addComponent(doc, 'Card');
      },
    },
  );
}

describe('Components panel', () => {
  it('shows the file tree, follows canvas selection, and opens closed folders for search', async () => {
    const view = await render();
    const { user } = view;
    const shared = screen.getByRole('region', { name: 'Shared' });
    expect(
      within(shared)
        .getAllByRole('listitem')
        .map((row) => row.getAttribute('aria-label')),
    ).toEqual(['All files', 'Website']);
    expect(screen.getByRole('heading', { name: /Design system/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Card/ })).toBeTruthy();
    const folder = screen.getByRole('button', { name: /Buttons/ });
    expect(folder.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /^Primary/ })).toBeNull();

    await user.click(folder);
    const buttons = screen.getByRole('region', { name: 'Buttons' });
    expect(
      within(buttons)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      expect.stringContaining('Ghost'),
      expect.stringContaining('Primary'),
    ]);

    const graph = view.doc.getPages()[0]!.sceneGraph;
    const card = [...graph.getAllNodes().values()].find(
      (node) => node.name === 'Card',
    )!;
    const cardRow = screen.getByRole('button', { name: /^Card/ });
    expect(cardRow.getAttribute('aria-current')).not.toBe('true');
    act(() => {
      useActivePageStore.getState().setActivePageId(view.doc.getPages()[0]!.id);
      useSelectionStore
        .getState()
        .setSelection([nodeSceneTarget(card.id as NodeId)]);
    });
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: /^Card/ })
          .getAttribute('aria-current'),
      ).toBe('true'),
    );
    act(() => {
      useSelectionStore.getState().setSelection([]);
    });
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: /^Card/ })
          .getAttribute('aria-current'),
      ).not.toBe('true'),
    );

    const buttonsToggle = screen.getByRole('button', { name: /Buttons/ });
    await user.click(buttonsToggle);
    expect(buttonsToggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /^Primary/ })).toBeNull();
    await user.type(
      screen.getByRole('searchbox', { name: 'Search components' }),
      'prim',
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Card/ })).toBeNull(),
    );
    expect(screen.getByRole('button', { name: /^Primary/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Ghost/ })).toBeNull();
    expect(screen.getByRole('region', { name: 'Shared' })).toBeTruthy();
  });

  it('marks a component made from the selected frame', async () => {
    const { doc } = await render();
    const page = doc.getPages()[0]!;
    const frame = {
      ...createTestNode('frame', { children: { clipContent: false } }),
      name: 'Banner',
    };
    act(() => {
      attachSceneGraph(page.sceneGraph);
      useActivePageStore.getState().setActivePageId(page.id);
      page.sceneGraph.addNode(frame);
      useSelectionStore
        .getState()
        .setSelection([nodeSceneTarget(frame.id as NodeId)]);
    });
    await act(async () => {
      expect((await createComponentFromSelection()).ok).toBe(true);
    });
    const row = await screen.findByRole('button', { name: /^Banner/ });
    expect(row.getAttribute('aria-current')).toBe('true');
  });

  it('files a component in the folder it is dragged onto', async () => {
    const view = await render();
    const graph = view.doc.getPages()[0]!.sceneGraph;
    const card = screen.getByRole('button', { name: /^Card/ });
    const folder = screen.getByRole('button', { name: /Buttons/ });
    // jsdom has no layout: whatever the pointer is over is the folder row.
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => folder,
    });
    const pointer = (type: string, x: number) =>
      act(() => {
        window.dispatchEvent(
          new MouseEvent(type, { clientX: x, clientY: 10, button: 0 }),
        );
      });

    fireEvent.pointerDown(card, { button: 0, clientX: 0, clientY: 10 });
    pointer('pointermove', 30);
    expect(folder.hasAttribute('data-drop-over')).toBe(true);
    pointer('pointerup', 30);

    await waitFor(() =>
      expect(
        [...graph.getAllNodes().values()].some(
          (node) => node.name === 'Buttons/Card',
        ),
      ).toBe(true),
    );
    expect(folder.hasAttribute('data-drop-over')).toBe(false);
  });

  it('makes a folder from its button, named in place, and files a component in it', async () => {
    const view = await render();
    const { user } = view;
    await user.click(screen.getByRole('button', { name: 'New folder' }));
    const field = screen.getByRole('textbox', { name: 'Folder name' });
    await user.clear(field);
    await user.type(field, 'Cards{Enter}');
    const folder = screen.getByRole('button', { name: /^Cards/ });
    expect(folder.getAttribute('aria-expanded')).toBe('false');

    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => folder,
    });
    const card = screen.getByRole('button', { name: /^Card(?!s)/ });
    fireEvent.pointerDown(card, { button: 0, clientX: 0, clientY: 10 });
    act(() => {
      window.dispatchEvent(
        new MouseEvent('pointermove', { clientX: 30, clientY: 10 }),
      );
      window.dispatchEvent(
        new MouseEvent('pointerup', { clientX: 30, clientY: 10 }),
      );
    });
    const graph = view.doc.getPages()[0]!.sceneGraph;
    await waitFor(() =>
      expect(
        [...graph.getAllNodes().values()].some(
          (node) => node.name === 'Cards/Card',
        ),
      ).toBe(true),
    );
  });

  it('renames and deletes a folder from its context menu', async () => {
    const view = await render();
    const { user } = view;
    const graph = view.doc.getPages()[0]!.sceneGraph;
    const names = () =>
      [...graph.getAllNodes().values()]
        .filter((node) => node.components.componentSet)
        .map((node) => node.name)
        .sort();

    fireEvent.contextMenu(screen.getByRole('button', { name: /^Buttons/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const field = screen.getByRole('textbox', { name: 'Folder name' });
    await user.clear(field);
    await user.type(field, 'Actions{Enter}');
    await waitFor(() =>
      expect(names()).toEqual(['Actions/Ghost', 'Actions/Primary', 'Card']),
    );

    fireEvent.contextMenu(
      await screen.findByRole('button', { name: /^Actions/ }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Delete folder' }),
    );
    await waitFor(() => expect(names()).toEqual(['Card', 'Ghost', 'Primary']));
  });
});
