import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AppShell,
  APP_SHELL_BAR_HEIGHT,
  APP_SHELL_STORAGE_KEYS,
  LEFT_CARD_MAX_WIDTH,
  LEFT_CARD_MIN_WIDTH,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  appShellStorage,
  useAppShellLeftPanelController,
} from '@/shared/app-shell';
import { Panel, usePanelController } from '@/shared/panel';

function TestRightOverlay({ children }: { children: ReactNode }) {
  const panel = usePanelController({
    side: 'right',
    defaultSize: 264,
    offset: 12,
    topOffset: 84,
  });
  return (
    <Panel.Provider {...panel}>
      <AppShell.RightPanel.Overlay aria-label='Inspector'>
        <div>{children}</div>
      </AppShell.RightPanel.Overlay>
    </Panel.Provider>
  );
}

function LeftCard() {
  const panel = useAppShellLeftPanelController();
  return (
    <Panel.Provider {...panel}>
      <Panel.ResizeHandle />
    </Panel.Provider>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('AppShell geometry', () => {
  it('floats the overlay over the main track, under one titlebar', () => {
    render(
      <AppShell.Frame aria-label='Workspace shell'>
        <AppShell.TopBar aria-label='Workspace titlebar'>
          Workspace controls
        </AppShell.TopBar>
        <AppShell.Main>
          <span>Workspace</span>
        </AppShell.Main>
        <TestRightOverlay>Inspector</TestRightOverlay>
      </AppShell.Frame>,
    );
    const frame = screen.getByRole('region', { name: 'Workspace shell' });
    const main = within(frame).getByRole('main');
    const overlay = within(frame).getByRole('complementary', {
      name: 'Inspector',
    });

    expect(frame.classList.contains('isolate')).toBe(true);
    expect(
      screen.getByRole('banner', { name: 'Workspace titlebar' }).style.height,
    ).toBe(`${APP_SHELL_BAR_HEIGHT}px`);
    expect(within(main).getByText('Workspace')).toBeTruthy();
    expect(main.contains(overlay)).toBe(false);
    expect(overlay.style.width).toBe('264px');
    expect(overlay.style.top).toBe('84px');
    expect(overlay.classList.contains('overflow-visible')).toBe(true);
  });

  it('keeps a left card between its limits under the keyboard', async () => {
    const user = userEvent.setup();
    render(<LeftCard />);
    const handle = screen.getByRole('separator', { name: 'Resize panel' });
    expect(handle.getAttribute('aria-valuenow')).toBe(
      String(PROPERTIES_PANEL_DEFAULT_WIDTH),
    );

    handle.focus();
    await user.keyboard('{Home}');
    expect(handle.getAttribute('aria-valuenow')).toBe(
      String(LEFT_CARD_MIN_WIDTH),
    );
    await user.keyboard('{End}');
    expect(handle.getAttribute('aria-valuenow')).toBe(
      String(LEFT_CARD_MAX_WIDTH),
    );
  });
});

describe('app shell persistence', () => {
  it('keeps dashboard shell preferences in the app-shell namespace', () => {
    appShellStorage.set(APP_SHELL_STORAGE_KEYS.workspaceRightCollapsed, true);

    expect(localStorage.getItem('app-shell:workspace:right:collapsed')).toBe(
      'true',
    );
    expect(localStorage.getItem('editor:panel:inspector:collapsed')).toBeNull();
    expect(
      appShellStorage.get(
        APP_SHELL_STORAGE_KEYS.workspaceRightCollapsed,
        false,
      ),
    ).toBe(true);
  });
});
