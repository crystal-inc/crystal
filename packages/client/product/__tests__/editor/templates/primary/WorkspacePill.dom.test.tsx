import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { renderWithDoc } from '../../../_test-utils';
import { RouterProvider } from '@/navigation/RouterProvider';
import { TRAFFIC_LIGHT_RESERVE } from '@/features/editor/templates/primary/shell/metrics';
import { WorkspacePill } from '@/features/editor/templates/primary/shell/WorkspacePill';
import { PanelsCollapsedProvider } from '@/features/editor/templates/primary/shell/PanelsCollapsedProvider';
import { usePanelsCollapsed } from '@/features/editor/templates/primary/shell/PanelsCollapsedContext';
import {
  EDITOR_STORAGE_KEYS,
  editorPanelPersistence,
} from '@/features/editor/core/storage/editorStorage';
import { AppShell } from '@/shared/app-shell';
import { usePanelController } from '@/shared/panel';

beforeEach(() => {
  // The pill only renders while the panels are collapsed — seed that state so
  // the shared titlebar controls show their real label.
  localStorage.setItem('editor:panelsCollapsed', 'true');
});

afterEach(() => {
  cleanup();
  window.history.pushState(null, '', '/');
  // The controls persist the collapse flag — clear it so each test starts expanded.
  localStorage.clear();
});

/** Echoes the collapse flag so a test can assert the toggle flipped it. */
function CollapsedProbe() {
  const { collapsed } = usePanelsCollapsed();
  return <span>{String(collapsed)}</span>;
}

function TestPanelsController({ children }: { children: React.ReactNode }) {
  const sidebar = usePanelController({
    side: 'left',
    defaultWidth: 240,
    persistence: editorPanelPersistence({
      collapsedKey: EDITOR_STORAGE_KEYS.sidebarCollapsed,
    }),
  });

  return (
    <AppShell.Provider
      state={{
        leftCollapsed: sidebar.state.collapsed,
        rightCollapsed: false,
      }}
      actions={{
        toggleLeft: sidebar.actions.toggle,
        toggleRight: () => undefined,
      }}
      meta={{}}
    >
      <PanelsCollapsedProvider
        collapsed={sidebar.state.collapsed}
        toggle={sidebar.actions.toggle}
      >
        {children}
      </PanelsCollapsedProvider>
    </AppShell.Provider>
  );
}

function renderPill() {
  return renderWithDoc(
    <RouterProvider>
      <TestPanelsController>
        <WorkspacePill />
        <CollapsedProbe />
      </TestPanelsController>
    </RouterProvider>,
  );
}

describe('WorkspacePill', () => {
  it('rejects missing controlled state instead of creating another controller', () => {
    expect(() =>
      render(
        // @ts-expect-error The provider intentionally requires controller state.
        <PanelsCollapsedProvider>
          <span>Chrome</span>
        </PanelsCollapsedProvider>,
      ),
    ).toThrow('PanelsCollapsedProvider requires collapsed and toggle');
  });

  it('renders compact titlebar controls outside the traffic-lights safe area', async () => {
    await renderPill();
    const controls = screen.getByTestId('collapsed-titlebar-controls');
    expect(controls.style.left).toBe(`${TRAFFIC_LIGHT_RESERVE}px`);
    expect(screen.getByRole('button', { name: 'Show sidebar' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Forward' })).toBeTruthy();
    expect(screen.queryByText('Personal Team')).toBeNull();
  });

  it('toggles + persists the collapsed flag when the toggle is clicked', async () => {
    const { user } = await renderPill();
    expect(screen.getByText('true')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Show sidebar' }));

    expect(screen.getByText('false')).toBeTruthy();
    expect(localStorage.getItem('editor:panelsCollapsed')).toBe('false');
  });
});
