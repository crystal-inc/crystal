import {
  act,
  cleanup,
  render,
  screen,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorZoomControl } from '@/features/editor/templates/primary/InspectorControls';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { renderWithDoc } from '@test/_test-utils';
import { OverlayProvider } from '@repo/ui-kit/overlays';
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
          size: 264,
          side: 'right',
          offset: 12,
          topOffset: 84,
        }}
        actions={{ toggle, resize: () => undefined }}
        meta={{ minSize: 200, maxSize: 600 }}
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
              surface='raised'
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

  it('exposes and toggles the floating view menu', async () => {
    useViewportStore.getState().setViewport({ scale: 1.25 });
    const user = userEvent.setup();
    useViewportStore.getState().setViewport({ scale: 1.25 });
    renderControls();

    const closedCapsule = screen.getByRole('button', {
      name: 'Open view options, 125%',
    });
    expect(closedCapsule.getAttribute('aria-expanded')).toBe('false');
    expect(closedCapsule.getAttribute('aria-controls')).toBe('zoom-panel');

    await user.click(closedCapsule);

    const openCapsule = screen.getByRole('button', {
      name: 'Close view options, 125%',
    });
    expect(openCapsule.getAttribute('aria-expanded')).toBe('true');
    expect(
      openCapsule.classList.contains('aria-expanded:bg-app-control-hover'),
    ).toBe(true);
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

  it('edits the active page color from the zoom menu and dismisses the nested picker first', async () => {
    const { doc, user } = await renderWithDoc(
      <OverlayProvider>
        <EditorZoomControl />
      </OverlayProvider>,
    );
    const page = doc.getPages()[0]!;
    act(() => useActivePageStore.getState().setActivePageId(page.id));
    try {
      await user.click(screen.getByRole('button', { name: /Open view options/ }));
      expect(screen.getByRole('button', { name: 'Zoom in' })).toBeTruthy();
      await user.click(screen.getByRole('button', { name: /^Canvas color/ }));
      const hex = screen.getByRole('textbox', { name: 'Hex color' });
      await user.clear(hex);
      await user.type(hex, '#336699');
      await user.tab();
      expect(doc.getPage(page.id)?.canvasBackground?.color).toBe('#336699');

      await user.keyboard('{Escape}');
      expect(screen.queryByRole('textbox', { name: 'Hex color' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Zoom in' })).toBeTruthy();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('button', { name: 'Zoom in' })).toBeNull();
    } finally {
      act(() => useActivePageStore.setState({ activePageId: null }));
    }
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
    const collapsedToggle = screen.getByRole('button', {
      name: 'Show inspector',
    });
    expect(collapsedToggle).not.toBeNull();
    expect(collapsedToggle.classList.contains('bg-app-surface')).toBe(true);
    expect(collapsedToggle.classList.contains('bg-app-control')).toBe(false);
    expect(
      screen.getByRole('button', { name: /Open view options/ }),
    ).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show inspector' }));

    expect(
      screen.getByRole('complementary', { name: 'Inspector' }),
    ).not.toBeNull();
  });
});
