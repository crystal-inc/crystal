import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import type { ReactElement } from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { uniformValue } from '@repo/shared';
import { renderWithDoc } from '../../../../_test-utils';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { CornerRadiusInputs } from '@/features/editor/ui/properties/sections/CornerRadiusInputs';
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

  it('keeps Corner Radius closed until the header action reveals its input', async () => {
    const { user } = await renderForRect(
      <PropertyPanelSelectionHarness
        ids={['rect']}
        component={CornerRadiusInputs}
      />,
    );
    const toggle = screen.getByRole('button', { name: 'Corner Radius' });

    expect(toggle.querySelector('svg')).toBeNull();
    await expectLocked(toggle, user);
    await user.click(screen.getByRole('button', { name: 'Add corner radius' }));

    await waitFor(() => {
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(toggle.querySelector('svg')).toBeTruthy();
      expect(screen.getByLabelText('Corner radius')).toBeTruthy();
    });

    const modeButton = screen.getByTitle('Per-corner radius');
    const actionGroup = modeButton.parentElement;
    expect(actionGroup?.hasAttribute('data-corner-radius-actions')).toBe(true);
    expect(actionGroup?.children).toHaveLength(1);
    expect(actionGroup?.classList.contains('rounded-md')).toBe(true);
    expect(actionGroup?.style.background).toBe('var(--panel-input-bg)');
    expect(modeButton.classList.contains('size-7')).toBe(true);
  });

  it('groups smoothing and radius mode with a divider when both are visible', async () => {
    const { user } = await renderForRect(
      <PropertyPanelSelectionHarness
        ids={['rect']}
        component={CornerRadiusInputs}
      />,
      12,
    );

    const smoothing = screen.getByTitle('Corner smoothing');
    const modeButton = screen.getByTitle('Per-corner radius');
    const actionGroup = modeButton.parentElement;

    expect(actionGroup).toBe(smoothing.parentElement);
    expect(actionGroup?.hasAttribute('data-corner-radius-actions')).toBe(true);
    expect(actionGroup?.children).toHaveLength(2);
    expect(
      actionGroup?.classList.contains(
        '[&>button+button]:border-[var(--panel-separator)]',
      ),
    ).toBe(true);
    expect(smoothing.classList.contains('size-7')).toBe(true);
    expect(modeButton.classList.contains('size-7')).toBe(true);

    await user.click(smoothing);
    expect(smoothing.classList.contains('bg-[var(--panel-bg)]')).toBe(true);
    expect(smoothing.classList.contains('ring-1')).toBe(true);
    expect(smoothing.classList.contains('ring-[var(--panel-border)]')).toBe(
      true,
    );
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
