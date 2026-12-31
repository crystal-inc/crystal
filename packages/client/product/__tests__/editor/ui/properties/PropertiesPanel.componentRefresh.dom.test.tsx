import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode, hasComponent } from '@repo/engine/nodes';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { renderWithDoc } from '../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createInstance } from '@/features/editor/core/operations/component-nodes/createInstance';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';

afterEach(() => {
  setCurrentLocalScene(null);
  cleanup();
  useSelectionStore.getState().clearSelection();
});

async function renderCard() {
  return renderWithDoc(<PrimaryPropertiesPanel />, {
    setup: (doc) => {
      const page = doc.getPages()[0]!;
      page.sceneGraph.addNode({
        ...createNode('frame', {
          transform: { x: 40, y: 30, width: 100, height: 80, rotation: 0 },
        }),
        id: 'card',
        name: 'Card',
      });
      attachSceneGraph(page.sceneGraph);
      setCurrentLocalScene(new LocalScene(page.sceneGraph));
      useSelectionStore.getState().setSelection([nodeSceneTarget('card')]);
    },
  });
}

const componentToggle = (name: 'Create component' | 'Remove component') =>
  screen.getByRole('button', { name });

describe('properties panel component toggle', () => {
  it('shows the selection as a component without reselecting it', async () => {
    const { user } = await renderCard();

    const toggle = componentToggle('Create component');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    await user.click(toggle);

    await waitFor(() =>
      expect(
        componentToggle('Remove component').getAttribute('aria-pressed'),
      ).toBe('true'),
    );
    expect(
      screen.getByRole('button', { name: 'Rename selected layer' }).textContent,
    ).toBe('Default 1');
    // The component's own options, without leaving and re-entering it.
    const variants = () =>
      within(screen.getByRole('list', { name: 'Variants' }))
        .getAllByRole('button')
        .map((row) => row.textContent);
    expect(variants()).toEqual(['Default 1']);
    expect(
      screen
        .getByRole('button', { name: 'Default 1' })
        .getAttribute('aria-current'),
    ).toBe('true');

    // A new variant is listed the moment it exists.
    await user.click(screen.getByRole('button', { name: 'Add to component' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Variant' }));
    await waitFor(() => expect(variants()).toHaveLength(2));
  });

  it('lands on the new component when the selection had to be wrapped', async () => {
    // A rectangle is not a frame: creating a component wraps it in a new
    // variant. The panel must show that component, not the rectangle now
    // sitting inside it.
    const { user, doc } = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (doc) => {
        const page = doc.getPages()[0]!;
        page.sceneGraph.addNode({
          ...createNode('rect', {
            transform: { x: 40, y: 30, width: 100, height: 80, rotation: 0 },
          }),
          id: 'shape',
          name: 'Shape',
        });
        attachSceneGraph(page.sceneGraph);
        setCurrentLocalScene(new LocalScene(page.sceneGraph));
        useSelectionStore.getState().setSelection([nodeSceneTarget('shape')]);
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;

    await user.click(componentToggle('Create component'));

    await waitFor(() =>
      expect(
        componentToggle('Remove component').getAttribute('aria-pressed'),
      ).toBe('true'),
    );
    const variantId = graph.getNode('shape')!.parentId!;
    expect(variantId).not.toBe('shape');
    expect(hasComponent(graph.getNode(variantId)!, 'componentVariant')).toBe(
      true,
    );
    expect(screen.getByRole('list', { name: 'Variants' })).toBeTruthy();
  });

  it("edits the set's properties from a selected variant", async () => {
    const { user, doc } = await renderCard();
    const graph = doc.getPages()[0]!.sceneGraph;
    await user.click(componentToggle('Create component'));
    await waitFor(() =>
      expect(componentToggle('Remove component')).toBeTruthy(),
    );
    const setId = graph.getNode('card')!.parentId!;

    // The variant is what a canvas click selects; its set is one step away.
    await user.click(
      await screen.findByRole('button', { name: 'Add to component' }),
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Boolean property' }),
    );
    const nameField = await screen.findByRole('textbox', {
      name: 'Property 1 name',
    });
    await user.clear(nameField);
    await user.type(nameField, 'Show icon{Enter}');

    await waitFor(() => {
      const set = graph.getNode(setId)!;
      expect(
        hasComponent(set, 'componentPropertyDefs')
          ? set.components.componentPropertyDefs.definitions.map((d) => d.name)
          : [],
      ).toEqual(['Show icon']);
    });
    expect(hasComponent(graph.getNode('card')!, 'componentPropertyDefs')).toBe(
      false,
    );
  });

  it('removes the component again as one undo step', async () => {
    const { user, doc } = await renderCard();
    const graph = doc.getPages()[0]!.sceneGraph;
    await user.click(componentToggle('Create component'));
    await waitFor(() =>
      expect(componentToggle('Remove component')).toBeTruthy(),
    );
    const undoBefore = doc.undo.undoStackLength;

    await user.click(componentToggle('Remove component'));

    await waitFor(() =>
      expect(componentToggle('Create component')).toBeTruthy(),
    );
    const card = graph.getNode('card')!;
    expect(card.parentId).toBeNull();
    expect(card.name).toBe('Card');
    expect(hasComponent(card, 'componentVariant')).toBe(false);
    expect(hasComponent(card, 'componentLayer')).toBe(false);
    expect(card.components.transform).toMatchObject({ x: 40, y: 30 });
    expect(
      [...graph.getAllNodes().values()].some((n) =>
        hasComponent(n, 'componentSet'),
      ),
    ).toBe(false);
    expect(doc.undo.undoStackLength).toBe(undoBefore + 1);
  });

  it('refuses to remove a component that still has instances', async () => {
    const { user, doc } = await renderCard();
    await user.click(componentToggle('Create component'));
    await waitFor(() =>
      expect(componentToggle('Remove component')).toBeTruthy(),
    );
    const setId = doc.getPages()[0]!.sceneGraph.getNode('card')!.parentId!;
    const instance = await createInstance({
      componentSetId: setId,
      position: { x: 300, y: 0 },
    });
    expect(instance.ok).toBe(true);
    // Placing an instance selects it; go back to the component.
    act(() =>
      useSelectionStore.getState().setSelection([nodeSceneTarget('card')]),
    );

    await waitFor(() =>
      expect(
        (componentToggle('Remove component') as HTMLButtonElement).disabled,
      ).toBe(true),
    );
    expect(
      screen.getByRole('group', {
        name: 'Remove component',
        description: /1 instance/,
      }),
    ).toBeTruthy();

    // Copies made and removed by someone else, with the component selected.
    const { sceneGraph } = doc.getPages()[0]!;
    const placed = sceneGraph.getNode(instance.data!.instanceId)!;
    act(() => sceneGraph.addNode({ ...placed, id: 'copy' }));
    expect(
      screen.getByRole('group', {
        name: 'Remove component',
        description: /2 instances/,
      }),
    ).toBeTruthy();
    act(() => {
      sceneGraph.removeNode('copy');
      sceneGraph.removeNode(placed.id);
    });
    await waitFor(() =>
      expect(
        (componentToggle('Remove component') as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });
});
