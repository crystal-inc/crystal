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
    <AppearanceInputs selection={selection} cornerRadiusSelection={selection} />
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

describe('additive property sections — empty state', () => {
  it('keeps Fill closed until the header action adds the first fill', async () => {
    const { user } = await renderForRect(
      <PropertyPanelSelectionHarness ids={['rect']} component={FillInputs} />,
    );
    const toggle = screen.getByRole('button', { name: 'Fill' });

    expect(screen.queryByText('No fills')).toBeNull();
    expect(toggle.querySelector('svg')).toBeNull();
    await expectLocked(toggle, user);
    await user.click(screen.getByRole('button', { name: 'Add fill' }));

    await waitFor(() => {
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(toggle.querySelector('svg')).toBeTruthy();
      expect(screen.getByLabelText('Fill 1 opacity')).toBeTruthy();
    });
  });

  it('shows the corner radius beside opacity, with no category to open', async () => {
    const { user } = await renderForRect(<AppearanceCornerHarness />);
    await user.click(screen.getByRole('button', { name: 'Appearance' }));

    // Corner Radius is no longer a category of its own, so there is no header
    // to open and no `+` to reveal the field — a radius of zero is a fact about
    // the node, and a category you must open to learn nothing is worse than the
    // row it was hiding.
    expect(screen.queryByRole('button', { name: 'Corner Radius' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Add corner radius' }),
    ).toBeNull();
    expect(screen.getByLabelText('Corner radius')).toBeTruthy();
    expect(screen.getByLabelText('Opacity')).toBeTruthy();
  });

  it('offers only the expand control until the corners are expanded', async () => {
    const { user } = await renderForRect(<AppearanceCornerHarness />, 12);
    await user.click(screen.getByRole('button', { name: 'Appearance' }));

    // Collapsed, the row states one value and offers the one control that acts
    // on it. Smoothing beside it would be a second question asked before the
    // first was answered.
    expect(screen.queryByTitle('Corner smoothing')).toBeNull();
    const modeButton = screen.getByTitle('Per-corner radius');
    const actionGroup = modeButton.parentElement;
    expect(actionGroup?.hasAttribute('data-corner-radius-actions')).toBe(true);
    expect(actionGroup?.children).toHaveLength(1);
    expect(modeButton.classList.contains('size-7')).toBe(true);
  });

  it('offers smoothing on a shape with no radius yet', async () => {
    const { user } = await renderForRect(<AppearanceCornerHarness />);
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    await user.click(screen.getByTitle('Per-corner radius'));

    // Smoothing at radius zero changes no pixel — but hiding the control until
    // a radius exists makes it appear from nowhere the moment one is typed, and
    // leaves a reader who came to smooth a corner unable to find the setting
    // before they have made the corner.
    expect(screen.getByTitle('Corner smoothing')).toBeTruthy();
  });

  it('offers smoothing on a shape that cannot expand its corners', async () => {
    // A polygon takes ONE radius at every vertex, so it never offers the
    // expand control. Gating smoothing on expansion put it behind a door this
    // shape does not have — while the engine's corner kernel smooths a star
    // exactly as it smooths a rectangle.
    const rendered = await renderWithDoc(<div />);
    const page = rendered.doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    page.sceneGraph.addNode({
      ...createNode('polygon', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        cornerRadius: { cornerRadius: uniformValue(8) },
      }),
      id: 'rect',
    });
    rendered.rerender(<AppearanceCornerHarness />);
    await rendered.user.click(
      screen.getByRole('button', { name: 'Appearance' }),
    );

    expect(screen.queryByTitle('Per-corner radius')).toBeNull();
    expect(screen.getByTitle('Corner smoothing')).toBeTruthy();
  });

  it('reveals smoothing beneath the corners once they are expanded', async () => {
    const { user } = await renderForRect(<AppearanceCornerHarness />, 12);
    await user.click(screen.getByRole('button', { name: 'Appearance' }));
    await user.click(screen.getByTitle('Per-corner radius'));

    // Expanding reveals what each corner is; it does not take away the ability
    // to say "all of them, this".
    expect(screen.getByLabelText('Corner radius')).toBeTruthy();
    expect(screen.getByLabelText('Corner radius top left')).toBeTruthy();
    expect(screen.getByLabelText('Corner radius bottom right')).toBeTruthy();

    // And smoothing arrives at the FOOT of the same gutter the expand control
    // heads — one column, pinned at both ends.
    const smoothing = screen.getByTitle('Corner smoothing');
    const modeButton = screen.getByTitle('Uniform radius');
    const actionGroup = modeButton.parentElement;
    expect(actionGroup).toBe(smoothing.parentElement);
    expect(actionGroup?.classList.contains('justify-between')).toBe(true);
    expect(actionGroup?.children).toHaveLength(2);
    expect(actionGroup?.firstElementChild).toBe(modeButton);
    expect(actionGroup?.lastElementChild).toBe(smoothing);

    await user.click(smoothing);
    expect(smoothing.getAttribute('aria-pressed')).toBe('true');
  });


  it('keeps Effects closed until an effect is chosen from the header picker', async () => {
    const { user } = await renderForRect(
      <PropertyPanelSelectionHarness
        ids={['rect']}
        component={EffectsInputs}
      />,
    );
    const toggle = screen.getByRole('button', { name: 'Effects' });

    expect(screen.queryByText('No effects')).toBeNull();
    expect(toggle.querySelector('svg')).toBeNull();
    await expectLocked(toggle, user);
    await user.click(screen.getByRole('button', { name: 'Add effect' }));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    const picker = screen.getByRole('menu');
    const dropShadow = screen.getByRole('menuitem', { name: 'Drop Shadow' });
    expect(picker.classList.contains('w-40')).toBe(true);
    expect(picker.classList.contains('rounded-md')).toBe(true);
    expect(picker.classList.contains('p-1')).toBe(true);
    expect(picker.style.background).toBe('var(--panel-bg)');
    expect(picker.style.border).toBe('0.5px solid var(--panel-border)');
    expect(picker.style.boxShadow).toBe('var(--panel-shadow)');
    expect(dropShadow.classList.contains('h-7')).toBe(true);

    await user.click(dropShadow);

    await waitFor(() => {
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(toggle.querySelector('svg')).toBeTruthy();
      expect(screen.getByText('Drop Shadow')).toBeTruthy();
    });
  });

  it('keeps Export available with defaults instead of an additive empty state', async () => {
    const { user } = await renderForRect(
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
    expect(screen.queryByRole('button', { name: 'Add export' })).toBeNull();
    expect(screen.queryByLabelText('Export format')).toBeNull();

    await user.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('Export format')).toBeTruthy();
  });
});
