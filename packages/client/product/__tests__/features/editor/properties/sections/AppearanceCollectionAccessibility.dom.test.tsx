import { PropertyPanelSelectionHarness } from '@test/_sceneTargetTestUtils';
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { createNode } from '@repo/engine/nodes';
import { createDefaultStroke, solidFill } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { FillInputs } from '@/features/editor/ui/properties/sections/FillInputs';
import { StrokeInputs } from '@/features/editor/ui/properties/sections/StrokeInputs';
import { EffectsInputs } from '@/features/editor/ui/properties/sections/EffectsInputs';
import { renderWithDoc } from '../../../../_test-utils';

afterEach(() => cleanup());

function isVisible(element: HTMLElement): boolean {
  for (
    let current: HTMLElement | null = element;
    current;
    current = current.parentElement
  ) {
    const style = getComputedStyle(current);
    if (
      current.hidden ||
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      style.opacity === '0'
    ) {
      return false;
    }
  }
  return true;
}

expect.extend({
  toBeVisible(received: unknown) {
    const pass = received instanceof HTMLElement && isVisible(received);
    return {
      pass,
      message: () => `expected element ${pass ? 'not ' : ''}to be visible`,
    };
  },
  toHaveValue(received: unknown, expected: string | number) {
    const actual =
      received instanceof HTMLInputElement ||
      received instanceof HTMLButtonElement
        ? received.value
        : undefined;
    const pass = actual === String(expected);
    return {
      pass,
      message: () =>
        `expected element value ${pass ? 'not ' : ''}to be ${String(expected)}`,
    };
  },
});

describe('appearance collection accessibility', () => {
  it('opens empty Stroke with its add action and exposes indexed appearance controls', async () => {
    const rendered = await renderWithDoc(<div />);
    const { doc, user } = rendered;
    const page = doc.getPages()[0]!;
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      fills: {
        fills: [
          solidFill({ r: 1, g: 0, b: 0, a: 1 }),
          solidFill({ r: 0, g: 1, b: 0, a: 1 }),
        ],
      },
      strokes: { strokes: [] },
      effects: {
        effects: [
          {
            type: 'dropShadow',
            visible: true,
            color: { r: 0, g: 0, b: 0, a: 1 },
            offset: { x: 3, y: 4 },
            radius: 5,
            spread: 6,
          },
          { type: 'blur', visible: true, radius: 7 },
        ],
      },
    });
    page.sceneGraph.addNode(rect);
    attachSceneGraph(page.sceneGraph);

    rendered.rerender(
      <>
        <PropertyPanelSelectionHarness ids={[rect.id]} component={FillInputs} />
        <PropertyPanelSelectionHarness
          ids={[rect.id]}
          component={StrokeInputs}
        />
        <PropertyPanelSelectionHarness
          ids={[rect.id]}
          component={EffectsInputs}
        />
      </>,
    );

    expect(screen.getByRole('group', { name: 'Fill 1' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'Fill 2' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Fill 1 color' })).toHaveValue(
      '#ff0000',
    );
    expect(screen.getByLabelText('Fill 1 opacity')).toHaveValue(100);
    expect(screen.getByRole('button', { name: 'Hide fill 1' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Remove fill 1' })).toBeVisible();

    const strokeToggle = screen.getByRole('button', { name: 'Stroke' });
    expect(screen.queryByText('No strokes')).toBeNull();
    expect(screen.queryByText('Add stroke')).toBeNull();
    expect(strokeToggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(strokeToggle);
    expect(strokeToggle.getAttribute('aria-expanded')).toBe('false');

    await user.click(screen.getByRole('button', { name: 'Add stroke' }));
    await waitFor(() => {
      expect(strokeToggle.getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByLabelText('Stroke 1 width')).toHaveValue(1);
    });
    const first = page.sceneGraph.getNode(rect.id)?.components.strokes
      ?.strokes[0];
    expect(first).toBeDefined();
    expect(screen.getByRole('group', { name: 'Stroke 1' })).toBeVisible();

    act(() => {
      page.sceneGraph.insertCollectionItem(
        rect.id,
        'strokes',
        { ...createDefaultStroke(), weight: uniformValue(2) },
        1,
      );
    });
    // One stroke's settings show at a time: choose the second to read them.
    await user.click(await screen.findByRole('group', { name: 'Stroke 2' }));
    expect(screen.getByLabelText('Stroke 2 width')).toHaveValue(2);

    expect(screen.getByRole('group', { name: 'Effect 1' })).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Effect 1 details' }),
    ).toHaveValue('Drop shadow');
    expect(
      screen.getByRole('button', { name: 'Remove effect 1' }),
    ).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Effect 1 details' }));
    expect(
      screen.getByRole('button', { name: 'Effect 1 color' }),
    ).toBeVisible();
    expect(screen.getByLabelText('Effect 1 offset x')).toBeVisible();
    expect(screen.getByLabelText('Effect 1 offset y')).toBeVisible();
    expect(screen.getByLabelText('Effect 1 radius')).toBeVisible();
    expect(screen.getByLabelText('Effect 1 spread')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Effect 2 details' }));
    expect(screen.getByLabelText('Effect 2 radius')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Fill 1 color' }));
    expect(screen.getByRole('textbox', { name: 'Hex color' })).toBeVisible();
  });
});
