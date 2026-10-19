import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { componentLayerId, LocalScene } from '@repo/engine/scene';
import { buildTextDocFragment } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { AUTO_LAYOUT_PROPERTY_TARGETS } from '@/features/editor/core/operations/autoLayoutPropertyTargets';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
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
  setCurrentLocalScene(null);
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
            children: {
              clipContent: false,
              flexLayout: {
                ...DEFAULT_FLEX_LAYOUT,
                sizing: { horizontal: 'fixed', vertical: 'fixed' },
                wrap: false,
              },
            },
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
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              participation: 'flow',
              bounds: { horizontal: {}, vertical: {} },
            },
            children: {
              clipContent: false,
              flexLayout: {
                ...DEFAULT_FLEX_LAYOUT,
                sizing: { horizontal: 'fixed', vertical: 'fixed' },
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
        setCurrentLocalScene(new LocalScene(graph));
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
      'Horizontal layout',
    ]) {
      expect(isDisabled(await screen.findByRole('button', { name }))).toBe(
        true,
      );
    }
    expect(
      screen.queryByRole('button', {
        name: 'Show advanced auto layout options',
      }),
    ).toBeNull();
    expect(
      isDisabled(await screen.findByRole('combobox', { name: 'Spacing' })),
    ).toBe(true);
    expect(
      isDisabled(await screen.findByRole('button', { name: 'Wrap' })),
    ).toBe(true);
    const gap = (await screen.findByLabelText('Gap')) as HTMLInputElement;
    expect(isDisabled(gap)).toBe(false);
    await rendered.user.click(gap);
    const editingGap = screen.getByLabelText('Gap') as HTMLInputElement;
    expect(editingGap.readOnly).toBe(false);
    await rendered.user.clear(editingGap);
    await rendered.user.type(editingGap, '31{Enter}');
    await waitFor(() => {
      expect(
        rendered.doc.getPages()[0]!.sceneGraph.getNode('card-instance')
          ?.components.instanceOverrides?.properties,
      ).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            layerPath: [nestedLayerId],
            property:
              AUTO_LAYOUT_PROPERTY_TARGETS.flexLayoutLeaf.distribution.gap,
            value: { kind: 'value', value: 31 },
          }),
        ]),
      );
      expect((screen.getByLabelText('Gap') as HTMLInputElement).value).toBe(
        '31.00',
      );
    });

    const padding = screen.getByLabelText(
      'Padding left and right',
    ) as HTMLInputElement;
    expect(isDisabled(padding)).toBe(false);
    await rendered.user.click(padding);
    const paddingEdit = screen.getByLabelText('Padding left and right');
    await rendered.user.clear(paddingEdit);
    await rendered.user.type(paddingEdit, '16{Enter}');
    await waitFor(() =>
      expect(
        (screen.getByLabelText('Padding left and right') as HTMLInputElement)
          .value,
      ).toBe('16'),
    );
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
      expect(
        screen.getByRole('combobox', { name: 'Swap component' }).textContent,
      ).toContain('Replacement');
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

    await rendered.user.click(await screen.findByLabelText('Size'));
    const editingSize = screen.getByLabelText('Size') as HTMLInputElement;
    await waitFor(() => {
      expect(document.activeElement).toBe(editingSize);
      expect(editingSize.selectionStart).toBe(0);
      expect(editingSize.selectionEnd).toBe(editingSize.value.length);
    });
    await rendered.user.clear(editingSize);
    await rendered.user.type(editingSize, '24{Enter}');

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
