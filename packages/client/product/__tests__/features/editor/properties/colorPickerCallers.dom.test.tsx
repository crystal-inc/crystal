import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { useState } from 'react';
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import type { ColorModifier, PrimitiveTokenValue } from '@repo/engine/tokens';
import type { WorkspaceDoc } from '@repo/workspace';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { CanvasColorControl } from '@/features/editor/ui/values/color/CanvasColorControl';
import { LayoutGridSection } from '@/features/editor/ui/properties/sections/LayoutGridSection';
import { ColorModifierEditor } from '@/features/editor/ui/values/color/ColorModifierEditor';
import { ColorValueInput } from '@/features/tokens/shared/components/value-inputs/ColorValueInput';
import { renderWithDoc } from '../../../_test-utils';

afterEach(() => cleanup());

function seedDocumentColor(doc: WorkspaceDoc) {
  const page = doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  const source = createNode('rect', {
    transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
  });
  page.sceneGraph.addNode(source);
  page.sceneGraph.updateCollectionItem(
    source.id,
    'fills',
    page.sceneGraph.getNode(source.id)!.components.fills!.fills[0]!
      .referenceId!,
    {
      paint: {
        type: 'solid',
        color: { r: 0, g: 1, b: 0, a: 1 },
      },
    },
  );
}

function expectSolidOnlyPicker({
  opacity,
  advanced = false,
}: {
  opacity: boolean;
  /** Whether this caller offers the colour modifier behind the picker's disclosure. */
  advanced?: boolean;
}) {
  const picker = screen.getByRole('dialog', { name: 'Color picker' });

  expect(
    within(picker).queryByRole('combobox', { name: 'Paint type' }),
  ).toBeNull();
  expect(screen.queryByRole('option', { name: 'Linear' })).toBeNull();
  expect(
    within(picker).queryByRole('slider', { name: 'Opacity' }) !== null,
  ).toBe(opacity);
  expect(within(picker).queryByRole('button', { name: /^Use #/ })).toBeNull();
  expect(
    within(picker).queryByRole('button', {
      name: /advanced color options/i,
    }) !== null,
  ).toBe(advanced);
}

function ColorTokenHarness() {
  const [value, setValue] = useState<PrimitiveTokenValue<'color'>>({
    type: 'color',
    source: '#3366CC80',
  });
  return <ColorValueInput value={value} onChange={setValue} />;
}

function NestedModifierHarness() {
  const [modifier, setModifier] = useState<ColorModifier>({
    type: 'mix',
    value: '0.5',
    space: 'srgb',
    color: '#FFFFFFFF',
  });
  return (
    <ColorModifierEditor
      modifier={modifier}
      onChange={setModifier}
      onRemove={() => undefined}
    />
  );
}

describe('contextual color picker capability matrix', () => {
  it('Canvas exposes solid color only, without opacity or an eyedropper', async () => {
    const { user } = await renderWithDoc(<CanvasColorControl />, {
      setup: seedDocumentColor,
    });

    await user.click(screen.getByRole('button', { name: /^Canvas color/ }));

    expectSolidOnlyPicker({ opacity: false });
    expect(screen.queryByRole('button', { name: 'Eyedropper' })).toBeNull();
  });

  it('Layout Grid exposes RGBA alpha but no unsupported paint controls', async () => {
    const { user } = await renderWithDoc(
      <PropertyPanelSelectionHarness
        ids={['frame']}
        component={LayoutGridSection}
      />,
      {
        setup: (doc) => {
          seedDocumentColor(doc);
          const page = doc.getPages()[0]!;
          page.sceneGraph.addNode({
            ...createNode('frame', {
              transform: {
                x: 0,
                y: 0,
                width: 200,
                height: 200,
                rotation: 0,
              },
            }),
            id: 'frame',
          });
        },
      },
    );

    await user.click(screen.getByLabelText('Add grid'));
    await user.click(await screen.findByText('Columns'));
    await user.click(
      await screen.findByRole('button', { name: 'Edit layout grid color' }),
    );

    expectSolidOnlyPicker({ opacity: true });
    expect(screen.getByRole('button', { name: 'Eyedropper' })).toBeTruthy();
  });

  it('Color token edits its modifier inside the picker, as any colour does', async () => {
    const { user } = await renderWithDoc(<ColorTokenHarness />, {
      setup: seedDocumentColor,
    });

    // The modal carries no modifier control of its own any more — a Token's
    // colour is edited exactly where a node's is.
    expect(screen.queryByRole('button', { name: '+ Modify' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Edit token color' }));

    // Still RGBA-only in what it can PAINT; the modifier is the one addition.
    expectSolidOnlyPicker({ opacity: true, advanced: true });
  });

  it('Nested modifier color exposes RGBA alpha without recursive Advanced', async () => {
    const { user } = await renderWithDoc(<NestedModifierHarness />, {
      setup: seedDocumentColor,
    });

    await user.click(
      screen.getByRole('button', { name: 'Edit modifier mix color' }),
    );

    expectSolidOnlyPicker({ opacity: true });
  });
});
