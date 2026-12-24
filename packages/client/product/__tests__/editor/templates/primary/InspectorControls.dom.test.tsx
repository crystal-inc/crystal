import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorZoomControl } from '@/features/editor/templates/primary/InspectorControls';
import { useViewportStore } from '@/features/editor/core/stores/viewport';

describe('EditorZoomControl', () => {
  afterEach(() => {
    cleanup();
    useViewportStore.getState().resetViewport();
  });

  it('updates the displayed zoom and toggles its accessible view menu', async () => {
    const user = userEvent.setup();
    useViewportStore.getState().setViewport({ scale: 1 });
    render(<EditorZoomControl />);

    expect(
      screen.getByRole('button', { name: 'Open view options, 100%' })
        .textContent,
    ).toContain('100%');
    act(() => {
      useViewportStore.getState().setViewport({ scale: 1.247 });
    });

    const closedCapsule = screen.getByRole('button', {
      name: 'Open view options, 125%',
    });
    expect(closedCapsule.textContent).toContain('125%');
    expect(closedCapsule.getAttribute('aria-expanded')).toBe('false');
    expect(closedCapsule.getAttribute('aria-controls')).toBe('zoom-panel');

    await user.click(closedCapsule);

    const openCapsule = screen.getByRole('button', {
      name: 'Close view options, 125%',
    });
    expect(openCapsule.getAttribute('aria-expanded')).toBe('true');
    expect(openCapsule.classList.contains('aria-expanded:bg-app-control')).toBe(
      true,
    );
    expect(
      screen.getByRole('region', { name: 'View and zoom options' }),
    ).not.toBeNull();

    await user.click(
      screen.getByRole('button', {
        name: 'Close view options, 125%',
      }),
    );

    expect(
      screen
        .getByRole('button', {
          name: 'Open view options, 125%',
        })
        .getAttribute('aria-expanded'),
    ).toBe('false');
    expect(
      screen.queryByRole('region', { name: 'View and zoom options' }),
    ).toBeNull();
  });
});
