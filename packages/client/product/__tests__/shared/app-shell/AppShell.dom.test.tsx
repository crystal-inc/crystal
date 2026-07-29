import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AppShell,
  APP_SHELL_STORAGE_KEYS,
  APP_SHELL_BAR_HEIGHT,
  appShellStorage,
  type AppShellContextValue,
  useAppShellLeftPanelController,
} from '@/shared/app-shell';
import { Panel } from '@/shared/panel';
import { DEFAULT_WORK_SURFACE_COLOR } from '@/shared/work-surface';

function ShellProvider({
  children,
  leftCollapsed = false,
  rightCollapsed = false,
  toggleLeft = vi.fn(),
  toggleRight = vi.fn(),
}: {
  children: ReactNode;
  leftCollapsed?: boolean;
  rightCollapsed?: boolean;
  toggleLeft?: () => void;
  toggleRight?: () => void;
}) {
  const value: AppShellContextValue = {
    state: { leftCollapsed, rightCollapsed },
    actions: { toggleLeft, toggleRight },
    meta: {},
  };

  return <AppShell.Provider {...value}>{children}</AppShell.Provider>;
}

function StatefulRightPanel() {
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const value: AppShellContextValue = {
    state: { leftCollapsed: false, rightCollapsed },
    actions: {
      toggleLeft: () => undefined,
      toggleRight: () => setRightCollapsed((collapsed) => !collapsed),
    },
    meta: {},
  };

  return (
    <AppShell.Provider {...value}>
      <AppShell.PanelToggle side='right' />
      <AppShell.RightTrack width={312}>AI history</AppShell.RightTrack>
    </AppShell.Provider>
  );
}

function ResizableLeftPanel({ children }: { children: ReactNode }) {
  const panel = useAppShellLeftPanelController();

  return (
    <Panel.Provider {...panel}>
      <AppShell.LeftPanel>{children}</AppShell.LeftPanel>
    </Panel.Provider>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe('AppShell geometry', () => {
  it('reserves the right track width only while the right panel is expanded', () => {
    const shell = (rightCollapsed: boolean) => (
      <ShellProvider rightCollapsed={rightCollapsed}>
        <AppShell.Frame
          aria-label='Workspace shell'
          style={{
            gridTemplateRows: '1px',
            '--app-shell-bar-height': '1px',
          } as CSSProperties}
        >
          <AppShell.Main>Workspace</AppShell.Main>
          <AppShell.RightTrack width={312}>AI history</AppShell.RightTrack>
        </AppShell.Frame>
      </ShellProvider>
    );
    const { container, rerender } = render(shell(false));

    expect(
      screen.getByRole('complementary', { name: 'Right panel' }).style.width,
    ).toBe('312px');
    expect(screen.getByText('AI history')).toBeTruthy();

    rerender(shell(true));

    expect(
      screen.queryByRole('complementary', { name: 'Right panel' }),
    ).toBeNull();
    const collapsedTrack = container.querySelector<HTMLElement>(
      'aside[aria-label="Right panel"]',
    );
    expect(collapsedTrack?.style.width).toBe('0px');
    expect(screen.queryByText('AI history')).toBeNull();
  });

  it('places the complete sibling composition in explicit titlebar and content tracks', () => {
    render(
      <ShellProvider>
        <AppShell.Frame aria-label='Workspace shell'>
          <ResizableLeftPanel>Navigation</ResizableLeftPanel>
          <AppShell.TopBar aria-label='Workspace titlebar'>
            Workspace controls
          </AppShell.TopBar>
          <AppShell.Main>Workspace</AppShell.Main>
          <AppShell.RightTrack>AI history</AppShell.RightTrack>
        </AppShell.Frame>
      </ShellProvider>,
    );

    const frame = screen.getByRole('region', { name: 'Workspace shell' });
    const left = screen.getByRole('complementary', { name: 'Left panel' });
    const topBar = screen.getByRole('banner', {
      name: 'Workspace titlebar',
    });
    const main = screen.getByRole('main');
    const right = screen.getByRole('complementary', { name: 'Right panel' });

    expect(frame.style.gridTemplateColumns).toBe('auto minmax(0, 1fr) auto');
    expect(frame.style.gridTemplateRows).toBe(
      `${APP_SHELL_BAR_HEIGHT}px minmax(0, 1fr)`,
    );
    expect(frame.style.getPropertyValue('--app-shell-bar-height')).toBe(
      `${APP_SHELL_BAR_HEIGHT}px`,
    );
    expect(left.style.gridColumn).toBe('1');
    expect(left.style.gridRow).toBe('1 / 3');
    expect(topBar.style.gridColumn).toBe('2');
    expect(topBar.style.gridRow).toBe('1');
    expect(main.style.gridColumn).toBe('2');
    expect(main.style.gridRow).toBe('2');
    expect(main.style.minWidth).toBe('0px');
    expect(main.style.width).toBe('100%');
    expect(right.style.gridColumn).toBe('3');
    expect(right.style.gridRow).toBe('2');
  });

  it('makes the shared left panel keyboard-resizable within app limits', async () => {
    const user = userEvent.setup();
    render(
      <ShellProvider>
        <ResizableLeftPanel>Navigation</ResizableLeftPanel>
      </ShellProvider>,
    );

    const left = screen.getByRole('complementary', { name: 'Left panel' });
    const handles = screen.getAllByRole('separator', { name: 'Resize panel' });
    expect(handles).toHaveLength(1);
    const handle = handles[0];

    expect(left.style.width).toBe('240px');
    expect(handle?.getAttribute('aria-valuemin')).toBe('180');
    expect(handle?.getAttribute('aria-valuemax')).toBe('400');
    expect(handle?.getAttribute('aria-valuenow')).toBe('240');

    handle?.focus();
    await user.keyboard('{End}');

    expect(left.style.width).toBe('400px');
    expect(handle?.getAttribute('aria-valuenow')).toBe('400');
  });

  it('removes collapsed panel content and landmarks from the accessibility tree', () => {
    render(
      <ShellProvider leftCollapsed rightCollapsed>
        <AppShell.Frame aria-label='Collapsed shell'>
          <ResizableLeftPanel>Navigation</ResizableLeftPanel>
          <AppShell.Main>Workspace</AppShell.Main>
          <AppShell.RightTrack>AI history</AppShell.RightTrack>
          <AppShell.RightOverlay>Inspector</AppShell.RightOverlay>
        </AppShell.Frame>
      </ShellProvider>,
    );

    expect(
      screen.queryByRole('complementary', { name: 'Left panel' }),
    ).toBeNull();
    expect(
      screen.queryByRole('complementary', { name: 'Right panel' }),
    ).toBeNull();
    expect(
      screen.queryByRole('complementary', { name: 'Right overlay' }),
    ).toBeNull();
    expect(screen.queryByText('Navigation')).toBeNull();
    expect(screen.queryByText('AI history')).toBeNull();
    expect(screen.queryByText('Inspector')).toBeNull();
  });

  it('positions a right overlay over content without adding a grid track', () => {
    render(
      <ShellProvider>
        <AppShell.Frame aria-label='Editor shell'>
          <AppShell.Main>Canvas</AppShell.Main>
          <AppShell.RightOverlay width={264}>Inspector</AppShell.RightOverlay>
        </AppShell.Frame>
      </ShellProvider>,
    );

    const frame = screen.getByRole('region', { name: 'Editor shell' });
    const overlay = screen.getByRole('complementary', {
      name: 'Right overlay',
    });

    expect(frame.style.gridTemplateColumns).toBe('auto minmax(0, 1fr) auto');
    expect(overlay.style.position).toBe('absolute');
    expect(overlay.style.gridColumn).toBe('');
    expect(overlay.style.width).toBe('264px');
  });
});

describe('AppShell work surface', () => {
  it('renders an ordinary div with owned light-surface defaults', () => {
    render(
      <AppShell.WorkSurface
        aria-label='Work surface'
        className='custom-surface'
        style={{ padding: 8 }}
      >
        Content
      </AppShell.WorkSurface>,
    );

    const surface = screen.getByLabelText('Work surface');

    expect(surface.tagName).toBe('DIV');
    expect(surface.parentElement).not.toBeNull();
    expect(surface.dataset.workSurface).toBe('');
    expect(surface.classList.contains('custom-surface')).toBe(true);
    expect(surface.style.backgroundColor).toBe('rgb(252, 252, 252)');
    expect(surface.style.padding).toBe('8px');
    expect(surface.style.colorScheme).toBe('light');
    for (const [property, value] of [
      ['--foreground', '#111318'],
      ['--foreground-secondary', '#111318'],
      ['--foreground-muted', '#111318'],
      ['--foreground-subtle', '#484848'],
      ['--surface-hover', 'rgba(255, 255, 255, 0.85)'],
      ['--app-surface-bg', '#ffffff'],
      ['--app-control-bg', '#f3f3f3'],
      ['--app-control-hover-bg', '#ededed'],
    ] as const) {
      expect(surface.style.getPropertyValue(property)).toBe(value);
    }
    for (const [property, value] of [
      ['--color-foreground', 'var(--foreground)'],
      ['--color-foreground-secondary', 'var(--foreground-secondary)'],
      ['--color-foreground-muted', 'var(--foreground-muted)'],
      ['--color-foreground-subtle', 'var(--foreground-subtle)'],
      ['--color-surface-hover', 'var(--surface-hover)'],
      ['--color-app-surface', 'var(--app-surface-bg)'],
      ['--color-app-control', 'var(--app-control-bg)'],
      ['--color-app-control-hover', 'var(--app-control-hover-bg)'],
    ] as const) {
      expect(surface.style.getPropertyValue(property)).toBe(value);
    }
    expect(DEFAULT_WORK_SURFACE_COLOR).toBe('#fcfcfc');
  });

  it('allows callers to override owned style defaults', () => {
    render(
      <AppShell.WorkSurface style={{ backgroundColor: '#000000' }}>
        Content
      </AppShell.WorkSurface>,
    );

    expect(screen.getByText('Content').style.backgroundColor).toBe(
      'rgb(0, 0, 0)',
    );
  });
});

describe('AppShell controls', () => {
  it('updates the right panel and toggle name through accessible clicks', async () => {
    const user = userEvent.setup();
    render(<StatefulRightPanel />);

    await user.click(screen.getByRole('button', { name: 'Hide right panel' }));

    expect(
      screen.getByRole('button', { name: 'Show right panel' }),
    ).toBeTruthy();
    expect(
      screen.queryByRole('complementary', { name: 'Right panel' }),
    ).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show right panel' }));

    expect(
      screen.getByRole('button', { name: 'Hide right panel' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('complementary', { name: 'Right panel' }),
    ).toBeTruthy();
  });

  it('routes sidebar and history controls through injected actions', async () => {
    const user = userEvent.setup();
    const toggleLeft = vi.fn();
    const back = vi.fn();
    const forward = vi.fn();
    render(
      <ShellProvider toggleLeft={toggleLeft}>
        <AppShell.TitlebarControls back={back} forward={forward} />
      </ShellProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Forward' }));

    expect(toggleLeft).toHaveBeenCalledOnce();
    expect(back).toHaveBeenCalledOnce();
    expect(forward).toHaveBeenCalledOnce();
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
