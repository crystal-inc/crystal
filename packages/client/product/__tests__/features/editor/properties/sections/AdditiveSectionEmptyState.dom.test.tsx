import {
  PropertyPanelSelectionHarness,
  useResolvedNodeTargets,
} from '@test/_sceneTargetTestUtils';
import { createPropertyPanelSelection } from '@/features/editor/ui/properties/propertyPanelRegistry';
import type { ReactElement } from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { AppearanceInputs } from '@/features/editor/ui/properties/sections/AppearanceInputs';
import { PROPERTY_TARGET } from '@/features/editor/ui/properties/propertyTargets';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { ExportSection } from '@/features/editor/ui/properties/sections/ExportSection';

afterEach(cleanup);

async function renderForRect(section: ReactElement, radius?: number) {
  const rendered = await renderWithDoc(<div />);
  const page = rendered.doc.getPages()[0]!;
  attachSceneGraph(page.sceneGraph);
  page.sceneGraph.addNode({
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      fills: { fills: [] },
      cornerRadius:
        radius === undefined
          ? undefined
          : { cornerRadius: uniformValue(radius) },
    }),
    id: 'rect',
  });
  rendered.rerender(section);
  return rendered;
}

/**
 * Appearance with corner radius wired the way the panel wires it — the same
 * selection for both, since a rect resolves its own radius. The panel-level
 * harness passes one prop, and the point of these cases is the second.
 */
function AppearanceCornerHarness() {
  const targets = useResolvedNodeTargets(['rect']);
  const selection = createPropertyPanelSelection(targets);
  return (
    <AppearanceInputs
      selection={selection}
      cornerRadius={{
        selection,
        availability: selection.property(PROPERTY_TARGET.cornerRadius),
      }}
    />
  );
}

async function expectLocked(
  toggle: HTMLElement,
  user: Awaited<ReturnType<typeof renderForRect>>['user'],
) {
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect((toggle as HTMLButtonElement).disabled).toBe(true);
  await user.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
}

describe('additive property sections and appearance', () => {
  it('opens additive Fill and Effects content from their header actions, and exposes the default Export', async () => {
    const { user, doc, rerender } = await renderForRect(
      <PropertyPanelSelectionHarness ids={['rect']} component={FillInputs} />,
    );
    const fillToggle = screen.getByRole('button', { name: 'Fill' });

    expect(screen.queryByText('No fills')).toBeNull();
    expect(fillToggle.querySelector('svg')).toBeNull();
    await expectLocked(fillToggle, user);
    await user.click(screen.getByRole('button', { name: 'Add fill' }));

    await waitFor(() => {
      expect(fillToggle.getAttribute('aria-expanded')).toBe('true');
      expect(fillToggle.querySelector('svg')).toBeTruthy();
      expect(screen.getByLabelText('Fill 1 opacity')).toBeTruthy();
    });
    rerender(
      <PropertyPanelSelectionHarness
        ids={['rect']}
        component={EffectsInputs}
      />,
    );
    const effectsToggle = screen.getByRole('button', { name: 'Effects' });

    expect(screen.queryByText('No effects')).toBeNull();
    expect(effectsToggle.querySelector('svg')).toBeNull();
    await expectLocked(effectsToggle, user);
    await user.click(screen.getByRole('button', { name: 'Add effect' }));
    expect(effectsToggle.getAttribute('aria-expanded')).toBe('false');

    // The same header menu the Component section grows from.
    expect(screen.getByRole('menu')).toBeTruthy();
    const dropShadow = await screen.findByRole('menuitem', {
      name: 'Drop shadow',
    });

    await user.click(dropShadow);

    await waitFor(() => {
      expect(effectsToggle.getAttribute('aria-expanded')).toBe('true');
      expect(effectsToggle.querySelector('svg')).toBeTruthy();
      expect(screen.getByText('Drop shadow')).toBeTruthy();
    });
    await user.click(
      await screen.findByRole('combobox', { name: 'Effect 1 type' }),
    );
    await user.click(
      await screen.findByRole('option', { name: 'Background blur' }),
    );

    await waitFor(() =>
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('rect')!.components.effects
          ?.effects[0],
      ).toMatchObject({ type: 'backgroundBlur', radius: 10, visible: true }),
    );
    rerender(
      <PropertyPanelSelectionHarness
        ids={['rect']}
        component={ExportSection}
      />,
    );
    const toggle = screen
      .getAllByRole('button', { name: 'Export' })
      .find((button) => button.hasAttribute('aria-expanded'))!;

    expect((toggle as HTMLButtonElement).disabled).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    // A `+` adds another setting; the default row needs no adding first.
    expect(screen.getByRole('button', { name: 'Add export' })).toBeTruthy();
    expect(screen.queryByLabelText('Export format')).toBeNull();

    await user.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('Export format')).toBeTruthy();
  });

  it('reveals smoothing below the collapsed row only after expanding corners, then writes its amount', async () => {
    const { user, doc } = await renderForRect(<AppearanceCornerHarness />, 12);
    expect(
      screen.queryByRole('button', { name: 'Corner smoothing' }),
    ).toBeNull();
    const expand = screen.getByRole('button', { name: 'Per-corner radius' });
    const collapsedActions = expand.parentElement;
    expect(collapsedActions?.hasAttribute('data-corner-radius-actions')).toBe(
      true,
    );
    expect(collapsedActions?.children).toHaveLength(1);
    expect(expand.classList.contains('size-control')).toBe(true);
    await user.click(expand);

    // Expanding reveals what each corner is; it does not take away the ability
    // to say "all of them, this".
    expect(screen.getByLabelText('Corner radius')).toBeTruthy();
    expect(screen.getByLabelText('Corner radius top left')).toBeTruthy();
    expect(screen.getByLabelText('Corner radius bottom right')).toBeTruthy();

    // And smoothing arrives at the FOOT of the same gutter the expand control
    // heads — one column, pinned at both ends.
    const smoothing = screen.getByRole('button', { name: 'Corner smoothing' });
    const modeButton = screen.getByRole('button', { name: 'Uniform radius' });
    const actionGroup = modeButton.parentElement;
    expect(actionGroup).toBe(smoothing.parentElement);
    expect(actionGroup?.classList.contains('justify-between')).toBe(true);
    expect(actionGroup?.children).toHaveLength(2);
    expect(actionGroup?.firstElementChild).toBe(modeButton);
    expect(actionGroup?.lastElementChild).toBe(smoothing);

    await user.click(smoothing);
    expect(smoothing.getAttribute('aria-pressed')).toBe('true');

    // The amount is an ordinary field in the block, not a slider of its own.
    const amount = screen.getByRole('textbox', {
      name: 'Corner smoothing amount',
    });
    expect(amount.closest('[data-corner-radius-actions]')).toBeNull();
    await user.click(amount);
    await user.clear(amount);
    await user.type(amount, '60{Enter}');
    await waitFor(() =>
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('rect')!.components
          .cornerSmoothing?.cornerSmoothing,
      ).toBeCloseTo(0.6),
    );
  });
});
