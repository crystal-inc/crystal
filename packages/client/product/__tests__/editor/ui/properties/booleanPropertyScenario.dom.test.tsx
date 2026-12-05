import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode, hasComponent } from '@repo/engine/nodes';
import {
  isChildVisibleInInstance,
  LocalScene,
  nodeSceneTarget,
} from '@repo/engine/scene';
import { renderWithDoc } from '../../../_test-utils';
import { resolveTestSceneTarget } from '../../../_sceneTargetTestUtils';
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

const select = (id: string) =>
  act(() => useSelectionStore.getState().setSelection([nodeSceneTarget(id)]));

describe('boolean property — the whole user scenario in the full panel', () => {
  it('button → component → "Ikona" → bind icon → two instances → hide on one', async () => {
    const { user, doc } = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: (doc) => {
        const graph = doc.getPages()[0]!.sceneGraph;
        graph.addNode({
          ...createNode('frame', {
            transform: { x: 0, y: 0, width: 120, height: 40, rotation: 0 },
          }),
          id: 'button',
          name: 'Button',
        });
        graph.addNode(
          {
            ...createNode('rect', {
              transform: { x: 8, y: 8, width: 24, height: 24, rotation: 0 },
            }),
            id: 'icon',
            name: 'Icon',
          },
          'button',
        );
        attachSceneGraph(graph);
        setCurrentLocalScene(new LocalScene(graph));
        useSelectionStore.getState().setSelection([nodeSceneTarget('button')]);
      },
    });
    const graph = doc.getPages()[0]!.sceneGraph;

    // 2. component
    await user.click(screen.getByRole('button', { name: 'Create component' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Remove component' }),
      ).toBeTruthy(),
    );
    const setId = graph.getNode('button')!.parentId!;

    // 3. property
    await user.click(screen.getByRole('button', { name: 'Add to component' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Boolean property' }),
    );
    const nameField = await screen.findByRole('textbox', {
      name: 'Property 1 name',
    });
    await user.clear(nameField);
    await user.type(nameField, 'Ikona{Enter}');
    await waitFor(() =>
      expect(
        graph
          .getNode(setId)!
          .components.componentPropertyDefs?.definitions.map((d) => d.name),
      ).toEqual(['Ikona']),
    );
    const definitions = () =>
      graph.getNode(setId)!.components.componentPropertyDefs?.definitions ??
      [];
    const definition = definitions()[0]!;
    expect(definition).toMatchObject({
      name: 'Ikona',
      type: 'boolean',
      defaultValue: true,
    });

    // 4. bind the icon
    select('icon');
    await user.click(
      await screen.findByRole('combobox', { name: 'Apply boolean property' }),
    );
    await user.click(await screen.findByRole('option', { name: 'Ikona' }));
    await waitFor(() =>
      expect(
        graph.getNode('icon')!.components.componentPropertyRefs?.visible,
      ).toBe(definition.id),
    );

    // 5. two instances
    const a = await createInstance({
      componentSetId: setId,
      position: { x: 300, y: 0 },
    });
    const b = await createInstance({
      componentSetId: setId,
      position: { x: 500, y: 0 },
    });
    const aId = a.data!.instanceId as string;
    const bId = b.data!.instanceId as string;

    // 6. hide on one
    select(aId);
    const toggle = await screen.findByRole('checkbox', { name: 'Ikona' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    await user.click(toggle);

    // The switch shows what was chosen, on this instance only.
    await waitFor(() =>
      expect(
        screen
          .getByRole('checkbox', { name: 'Ikona' })
          .getAttribute('aria-checked'),
      ).toBe('false'),
    );
    select(bId);
    await waitFor(() =>
      expect(
        screen
          .getByRole('checkbox', { name: 'Ikona' })
          .getAttribute('aria-checked'),
      ).toBe('true'),
    );
    expect(hasComponent(graph.getNode(aId)!, 'instance')).toBe(true);

    const instance = (id: string) =>
      resolveTestSceneTarget(doc, nodeSceneTarget(id)).node;
    expect(
      instance(aId).components.componentProperties?.values[definition.id],
    ).toBe(false);
    const icon = graph.getNode('icon')!;
    expect(isChildVisibleInInstance(icon, instance(aId), definitions())).toBe(
      false,
    );
    expect(isChildVisibleInInstance(icon, instance(bId), definitions())).toBe(
      true,
    );

    select(setId);
    await user.click(
      await screen.findByRole('button', { name: 'Delete Ikona' }),
    );
    await waitFor(() =>
      expect(definitions().some((entry) => entry.id === definition.id)).toBe(
        false,
      ),
    );
    expect(
      graph.getNode('icon')!.components.componentPropertyRefs?.visible,
    ).toBeUndefined();
    expect(
      instance(aId).components.componentProperties?.values[definition.id],
    ).toBeUndefined();
  });
});
