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
import { useSelectionStore } from '@/features/editor/core/stores/selection';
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
  it('heads the tree with the file, with folders closed until opened', async () => {
    const { user } = await render();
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
  });

  it('always shows both shared folders, named after the project', async () => {
    await render();
    const shared = screen.getByRole('region', { name: 'Shared' });
    expect(
      within(shared)
        .getAllByRole('listitem')
        .map((row) => row.getAttribute('aria-label')),
    ).toEqual(['All files', 'Website']);
    cleanup();
    await render(null);
    expect(
      within(screen.getByRole('region', { name: 'Shared' })).getByRole(
        'listitem',
        { name: 'This project' },
      ),
    ).toBeTruthy();
  });

  it('opens every folder a search finds something in', async () => {
    const { user } = await render();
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

  it('marks the component selected on the canvas as the active row', async () => {
    const view = await render();
    const graph = view.doc.getPages()[0]!.sceneGraph;
    const card = [...graph.getAllNodes().values()].find(
      (node) => node.name === 'Card',
    )!;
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
  });

  it('says so when the file has no components', async () => {
    await renderWithProductData(<WorkSpaceComponents rootName='Empty' />);
    expect(screen.getByText(/No components yet/)).toBeTruthy();
  });
});
