import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorZoomControl } from '@/features/editor/templates/primary/InspectorControls';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { AppShell } from '@/shared/app-shell';
import { Panel } from '@/shared/panel';

function renderControls() {
  function TestEditorControls() {
    const [collapsed, setCollapsed] = useState(false);
    const toggle = () => setCollapsed((value) => !value);

    return (
      <Panel.Provider
        state={{
          collapsed,
          width: 264,
          side: 'right',
          offset: 12,
          topOffset: 84,
        }}
        actions={{ toggle, resize: () => undefined }}
        meta={{ minWidth: 200, maxWidth: 600 }}
      >
        <AppShell.Provider
          state={{ leftCollapsed: false, rightCollapsed: collapsed }}
          actions={{
            toggleLeft: () => undefined,
            toggleRight: toggle,
            back: () => undefined,
            forward: () => undefined,
          }}
          meta={{}}
        >
          <AppShell.RightPanel.Controls data-testid='inspector-controls'>
            <EditorZoomControl />
            <AppShell.PanelToggle
              side='right'
              collapsedLabel='Show inspector'
              expandedLabel='Hide inspector'
            />
          </AppShell.RightPanel.Controls>
          <AppShell.RightPanel.Overlay aria-label='Inspector'>
            <AppShell.RightPanel.Surface>
              Inspector content
            </AppShell.RightPanel.Surface>
          </AppShell.RightPanel.Overlay>
        </AppShell.Provider>
      </Panel.Provider>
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

  it('keeps the closed percentage control on a white raised tile', () => {
    renderControls();

    const zoom = screen.getByRole('button', {
      name: 'Open view options, 125%',
    });

    expect(zoom.classList.contains('bg-app-surface')).toBe(true);
    expect(
      zoom.classList.contains('[box-shadow:var(--app-surface-shadow)]'),
    ).toBe(true);
    expect(zoom.classList.contains('bg-app-control')).toBe(false);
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

  it('composes zoom and the panel toggle in one controls group', () => {
    renderControls();

    const controls = screen.getByTestId('inspector-controls');
    const zoom = screen.getByRole('button', {
      name: 'Open view options, 125%',
    });
    const toggle = screen.getByRole('button', { name: 'Hide inspector' });

    expect(controls.contains(zoom)).toBe(true);
    expect(controls.contains(toggle)).toBe(true);
  });
});
