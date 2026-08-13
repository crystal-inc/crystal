import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { componentLayerId } from '@repo/engine/scene';
import { buildTextDocFragment } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import { PrimaryPropertiesPanel } from '@/features/editor/templates/primary/PropertiesPanel';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { renderWithDoc } from '../../../_test-utils';

afterEach(() => {
  cleanup();
  useActivePageStore.setState({ activePageId: null });
  useSelectionStore.setState({ selection: createSceneSelection() });
  useSceneStore.setState({ graph: null, version: 0, structuralVersion: 0 });
});

describe('PropertiesPanel — instance descendant', () => {
  it('keeps component-owned layout disabled while allowing content and nested component edits', async () => {
    const nestedLayerId = componentLayerId('nested-icon');
    const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: async (doc) => {
        const page = doc.getPages()[0]!;
        const graph = page.sceneGraph;

        const iconSet = {
          ...createTestNode('frame', {
            componentSet: {
              defaultVariantId: 'icon-default',
              variantAxes: [],
            },
            componentPropertyDefs: {
              definitions: [
                {
                  id: 'show-detail',
                  name: 'Show detail',
                  type: 'boolean' as const,
                  defaultValue: true,
                },
              ],
            },
          }),
          id: 'icon-set',
          name: 'Icon',
        };
        const iconVariant = {
          ...createTestNode('frame', {
            componentVariant: { coordinates: {} },
          }),
          id: 'icon-default',
          name: 'Default',
        };
        const replacementSet = {
          ...createTestNode('frame', {
            componentSet: {
              defaultVariantId: 'replacement-default',
              variantAxes: [],
            },
          }),
          id: 'replacement-set',
          name: 'Replacement',
        };
        const replacementVariant = {
          ...createTestNode('frame', {
            componentVariant: { coordinates: {} },
          }),
          id: 'replacement-default',
          name: 'Default',
        };
        const cardSet = {
          ...createTestNode('frame', {
            componentSet: {
              defaultVariantId: 'card-default',
              variantAxes: [],
            },
          }),
          id: 'card-set',
          name: 'Card',
        };
        const cardVariant = {
          ...createTestNode('frame', {
            componentVariant: { coordinates: {} },
          }),
          id: 'card-default',
          name: 'Default',
        };
        const nested = {
          ...createTestNode('frame', {
            componentLayer: { id: nestedLayerId },
            instance: {
              componentSetId: iconSet.id,
              variantId: iconVariant.id,
            },
            instanceOverrides: { properties: [] },
            constraints: { horizontal: 'min', vertical: 'min' },
            layoutChild: {
              sizingAlongPrimary: 'fixed',
              sizingAlongCross: 'fixed',
              isAbsolute: false,
            },
            children: {
              clipContent: false,
              layout: {
                mode: 'horizontal',
                primaryAxisAlign: 'min',
                crossAxisAlign: 'min',
                paddingTop: 0,
                paddingRight: 0,
                paddingBottom: 0,
                paddingLeft: 0,
                gap: 0,
                itemReverseZIndex: false,
                widthSizing: 'fixed',
                heightSizing: 'fixed',
                wrap: false,
              },
            },
          }),
          id: 'nested-icon-source',
          name: 'Nested icon',
        };
        const rootInstance = {
          ...createTestNode('frame', {
            instance: {
              componentSetId: cardSet.id,
              variantId: cardVariant.id,
            },
            instanceOverrides: { properties: [] },
          }),
          id: 'card-instance',
          name: 'Card',
        };

        await doc.atomic('Seed nested instance', () => {
          graph.addNode(iconSet);
          graph.addNode(iconVariant, iconSet.id);
          graph.addNode(replacementSet);
          graph.addNode(replacementVariant, replacementSet.id);
          graph.addNode(cardSet);
          graph.addNode(cardVariant, cardSet.id);
          graph.addNode(nested, cardVariant.id);
          graph.addNode(rootInstance);
        });

        attachSceneGraph(graph);
        useActivePageStore.setState({ activePageId: page.id });
        useSelectionStore.setState({
          selection: createSceneSelection([
            {
              kind: 'instance-layer',
              instanceId: rootInstance.id,
              layerPath: [nestedLayerId],
            },
          ]),
        });
      },
    });

    const isDisabled = (element: HTMLElement) =>
      element.closest('fieldset[disabled]') !== null;

    for (const name of ['X', 'Y', 'Width', 'Height', 'Rotation']) {
      expect(isDisabled(await screen.findByLabelText(name))).toBe(true);
    }
    for (const name of [
      'Flip horizontal',
      'Flip vertical',
      'Toggle constraints',
    ]) {
      expect(isDisabled(await screen.findByRole('button', { name }))).toBe(
        true,
      );
    }
    expect(
      isDisabled(screen.getByRole('button', { name: 'Rename selected layer' })),
    ).toBe(false);
    expect(
      isDisabled(screen.getByRole('checkbox', { name: 'Clip content' })),
    ).toBe(false);
    const showDetail = screen.getByRole('checkbox', {
      name: 'Show detail',
    }) as HTMLInputElement;
    expect(isDisabled(showDetail)).toBe(false);
    expect(showDetail.checked).toBe(true);
    await rendered.user.click(showDetail);
    await waitFor(() => {
      expect(
        (
          screen.getByRole('checkbox', {
            name: 'Show detail',
          }) as HTMLInputElement
        ).checked,
      ).toBe(false);
    });

    await rendered.user.click(
      screen.getByRole('button', { name: 'Instance options' }),
    );
    expect(
      screen.queryByRole('menuitem', { name: 'Detach instance' }),
    ).toBeNull();
    await rendered.user.click(
      await screen.findByRole('menuitem', { name: 'Reset layer' }),
    );
    await waitFor(() => {
      expect(
        (
          screen.getByRole('checkbox', {
            name: 'Show detail',
          }) as HTMLInputElement
        ).checked,
      ).toBe(true);
    });

    const swap = screen.getByRole('combobox', { name: 'Swap component' });
    expect(isDisabled(swap)).toBe(false);
    await rendered.user.click(swap);
    await rendered.user.click(
      await screen.findByRole('option', { name: 'Replacement' }),
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Replacement' })).toBeTruthy();
    });
  });

  it('commits text-mark number edits through the resolved instance-layer target', async () => {
    const textLayerId = componentLayerId('label');
    const rootInstanceId = 'label-instance';
    const rendered = await renderWithDoc(<PrimaryPropertiesPanel />, {
      setup: async (doc) => {
        const page = doc.getPages()[0]!;
        const graph = page.sceneGraph;
        const set = {
          ...createTestNode('frame', {
            componentSet: {
              defaultVariantId: 'label-default',
              variantAxes: [],
            },
          }),
          id: 'label-set',
          name: 'Label',
        };
        const variant = {
          ...createTestNode('frame', {
            componentVariant: { coordinates: {} },
          }),
          id: 'label-default',
          name: 'Default',
        };
        const label = createTestNode('text', {
          componentLayer: { id: textLayerId },
        });
        label.id = 'label-source';
        label.name = 'Label';
        label.components.text!.doc = buildTextDocFragment([
          { runs: [{ text: 'Label', marks: [] }] },
        ]);
        const rootInstance = {
          ...createTestNode('frame', {
            instance: {
              componentSetId: set.id,
              variantId: variant.id,
            },
            instanceOverrides: { properties: [] },
          }),
          id: rootInstanceId,
          name: 'Label instance',
        };

        await doc.atomic('Seed text instance', () => {
          graph.addNode(set);
          graph.addNode(variant, set.id);
          graph.addNode(label, variant.id);
          graph.addNode(rootInstance);
        });

        attachSceneGraph(graph);
        useActivePageStore.setState({ activePageId: page.id });
        useSelectionStore.setState({
          selection: createSceneSelection([
            {
              kind: 'instance-layer',
              instanceId: rootInstance.id,
              layerPath: [textLayerId],
            },
          ]),
        });
      },
    });

    const size = await screen.findByLabelText('Size');
    await rendered.user.click(size);
    await rendered.user.clear(size);
    await rendered.user.type(size, '24{Enter}');

    await waitFor(() => {
      const properties = rendered.doc
        .getPages()[0]!
        .sceneGraph.getNode(rootInstanceId)!.components.instanceOverrides!
        .properties;
      expect(properties).toContainEqual({
        layerPath: [textLayerId],
        property: { kind: 'text-field', field: 'fontSize' },
        value: { kind: 'value', value: 24 },
      });
    });

    await rendered.user.click(
      screen.getByRole('button', { name: 'Horizontal alignment: center' }),
    );
    await waitFor(() => {
      const properties = rendered.doc
        .getPages()[0]!
        .sceneGraph.getNode(rootInstanceId)!.components.instanceOverrides!
        .properties;
      expect(properties).toContainEqual({
        layerPath: [textLayerId],
        property: { kind: 'text-field', field: 'textAlign' },
        value: { kind: 'value', value: 'center' },
      });
    });

    await rendered.user.click(
      screen.getByRole('button', { name: 'Show advanced text options' }),
    );
    await rendered.user.click(
      screen.getByRole('button', { name: 'List style: Bullet list' }),
    );
    await waitFor(() => {
      const properties = rendered.doc
        .getPages()[0]!
        .sceneGraph.getNode(rootInstanceId)!.components.instanceOverrides!
        .properties;
      expect(properties).toContainEqual({
        layerPath: [textLayerId],
        property: { kind: 'text-field', field: 'listStyle' },
        value: { kind: 'value', value: 'bullet' },
      });
    });
  });
});
