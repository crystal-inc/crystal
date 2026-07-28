import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { InspectorControls } from '@/features/editor/templates/primary/InspectorControls';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { Panel, usePanelController } from '@/shared/panel';

function renderControls() {
  function TestPanelProvider({ children }: { children: React.ReactNode }) {
    const value = usePanelController({
      side: 'right',
      defaultWidth: 264,
      offset: 12,
      topOffset: 84,
    });
    return <Panel.Provider {...value}>{children}</Panel.Provider>;
  }

  return render(
    <TestPanelProvider>
      <InspectorControls />
      <Panel.Root>Inspector content</Panel.Root>
    </TestPanelProvider>,
  );
}

describe('InspectorControls', () => {
  afterEach(() => {
    cleanup();
    useViewportStore.getState().resetViewport();
  });

  it('updates the visible and accessible rounded zoom percentage after render', () => {
    useViewportStore.getState().setViewport({ scale: 1 });
    renderControls();

    expect(
      screen.getByRole('button', {
        name: 'Open view options, 100%',
      }).textContent,
    ).toContain('100%');

    act(() => {
      useViewportStore.getState().setViewport({ scale: 1.247 });
    });

    expect(
      screen.getByRole('button', {
        name: 'Open view options, 125%',
      }).textContent,
    ).toContain('125%');
  });

  it('exposes and toggles the floating view menu', () => {
    renderControls();

    const closedCapsule = screen.getByRole('button', {
      name: 'Open view options, 125%',
    });
    expect(closedCapsule.getAttribute('aria-expanded')).toBe('false');
    expect(closedCapsule.getAttribute('aria-controls')).toBe('zoom-panel');

    fireEvent.click(closedCapsule);

    expect(
      screen
        .getByRole('button', {
          name: 'Close view options, 125%',
        })
        .getAttribute('aria-expanded'),
    ).toBe('true');
    expect(
      screen.getByRole('region', { name: 'View and zoom options' }),
    ).not.toBeNull();

    fireEvent.click(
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

  it('hides and restores the inspector without hiding the controls', () => {
    renderControls();

    expect(screen.getByRole('complementary')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Hide inspector' }));

    expect(screen.queryByRole('complementary')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Show inspector' }),
    ).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show inspector' }));

    expect(screen.getByRole('complementary')).not.toBeNull();
  });

  it('aligns the tiles with the inspector right offset', () => {
    renderControls();

    const controls = screen.getByTestId('inspector-controls');
    const zoom = screen.getByRole('button', {
      name: 'Open view options, 125%',
    });
    const toggle = screen.getByRole('button', { name: 'Hide inspector' });

    expect(controls.style.right).toBe('12px');
    expect(controls.style.top).toBe('48px');
    expect(controls.classList.contains('gap-2')).toBe(true);
    expect(zoom.style.height).toBe('30px');
    expect(zoom.classList.contains('gap-2')).toBe(true);
    expect(zoom.classList.contains('rounded-xl')).toBe(true);
    expect(zoom.classList.contains('bg-editor-control')).toBe(true);
    expect(zoom.classList.contains('motion-reduce:active:scale-100')).toBe(
      true,
    );
    expect(zoom.style.boxShadow).toBe('');
    const settingsIcon = zoom.querySelector('svg[aria-hidden="true"]');
    expect(settingsIcon).not.toBeNull();
    expect(toggle.style.height).toBe('30px');
    expect(toggle.style.width).toBe('30px');
    expect(toggle.style.boxShadow).toBe('var(--editor-surface-shadow)');
  });
});
