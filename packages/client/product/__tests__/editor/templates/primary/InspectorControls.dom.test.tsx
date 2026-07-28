import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorZoomControl } from '@/features/editor/templates/primary/InspectorControls';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { AppShell } from '@/shared/app-shell';

function renderControls() {
  function TestEditorControls() {
    const [collapsed, setCollapsed] = useState(false);

    return (
      <AppShell.Provider
        state={{ leftCollapsed: false, rightCollapsed: collapsed }}
        actions={{
          toggleLeft: () => undefined,
          toggleRight: () => setCollapsed((value) => !value),
        }}
        meta={{}}
      >
        <AppShell.RightControls data-testid='inspector-controls'>
          <EditorZoomControl />
          <AppShell.PanelToggle
            side='right'
            collapsedLabel='Show inspector'
            expandedLabel='Hide inspector'
            style={{
              boxShadow: collapsed ? undefined : 'var(--editor-surface-shadow)',
            }}
          />
        </AppShell.RightControls>
        <AppShell.RightOverlay aria-label='Inspector'>
          Inspector content
        </AppShell.RightOverlay>
      </AppShell.Provider>
    );
  }

  return render(<TestEditorControls />);
}

describe('EditorZoomControl', () => {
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

  it('exposes and toggles the floating view menu', async () => {
    const user = userEvent.setup();
    renderControls();

    const closedCapsule = screen.getByRole('button', {
      name: 'Open view options, 125%',
    });
    expect(closedCapsule.getAttribute('aria-expanded')).toBe('false');
    expect(closedCapsule.getAttribute('aria-controls')).toBe('zoom-panel');

    await user.click(closedCapsule);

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

  it('stays mounted while the shared panel toggle hides and restores the inspector', async () => {
    const user = userEvent.setup();
    renderControls();

    expect(
      screen.getByRole('complementary', { name: 'Inspector' }),
    ).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Hide inspector' }));

    expect(
      screen.queryByRole('complementary', { name: 'Inspector' }),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Show inspector' }),
    ).not.toBeNull();
    expect(
      screen.getByRole('button', { name: /Open view options/ }),
    ).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show inspector' }));

    expect(
      screen.getByRole('complementary', { name: 'Inspector' }),
    ).not.toBeNull();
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
