import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import {
  AppShell,
  useAppShellWorkSpaceController,
  WORK_SPACE_DEFAULT_WIDTH,
} from '@/shared/app-shell';
import { Panel } from '@/shared/panel';

function Harness({
  open,
  variant,
  children,
}: {
  open: boolean;
  variant?: 'framed' | 'flush';
  children: ReactNode;
}) {
  const panel = useAppShellWorkSpaceController();
  const value = open
    ? { ...panel, state: { ...panel.state, collapsed: false } }
    : panel;

  return (
    <Panel.Provider {...value}>
      <AppShell.WorkSpace aria-label='Variables' variant={variant}>
        {children}
      </AppShell.WorkSpace>
    </Panel.Provider>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('<AppShell.WorkSpace>', () => {
  it('renders nothing while collapsed', () => {
    render(<Harness open={false}>Body</Harness>);

    expect(screen.queryByRole('region', { name: 'Variables' })).toBeNull();
    expect(screen.queryByText('Body')).toBeNull();
  });

  it('takes the controller width and exposes a resize handle when open', () => {
    render(<Harness open>Body</Harness>);

    const space = screen.getByRole('region', { name: 'Variables' });

    expect(space.style.width).toBe(`${WORK_SPACE_DEFAULT_WIDTH}px`);
    expect(screen.getByText('Body')).toBeTruthy();
    expect(
      screen.getByRole('separator', { name: 'Resize panel' }),
    ).toBeTruthy();
  });

  it('takes input, unlike the canvas surface it sits beside', () => {
    render(<Harness open>Body</Harness>);

    const space = screen.getByRole('region', { name: 'Variables' });

    expect(space.classList.contains('pointer-events-auto')).toBe(true);
  });

  it('uses a subtle border without an inset shadow', () => {
    render(<Harness open>Body</Harness>);

    const space = screen.getByRole('region', { name: 'Variables' });
    const surface = screen.getByText('Body');
    const border = space.querySelector<HTMLElement>(
      '[data-app-shell-work-space-border]',
    );

    expect(space.style.backgroundColor).toBe('var(--app-surface-bg)');
    expect(surface.classList.contains('bg-app-surface')).toBe(true);
    expect(surface.style.boxShadow).toBe('');
    expect(border?.style.border).toBe('1px solid var(--panel-border)');
    expect(border?.style.boxShadow).toBe('');
    expect(border?.classList.contains('pointer-events-none')).toBe(true);
  });

  it('fills the whole panel without a frame in the flush variant', () => {
    render(
      <Harness open variant='flush'>
        Chat body
      </Harness>,
    );

    const space = screen.getByRole('region', { name: 'Variables' });
    const surface = screen.getByText('Chat body');

    expect(surface.style.top).toBe('0px');
    expect(surface.style.right).toBe('0px');
    expect(surface.style.bottom).toBe('0px');
    expect(surface.style.left).toBe('0px');
    expect(surface.style.borderRadius).toBe('0px');
    expect(
      space.querySelector('[data-app-shell-work-space-border]'),
    ).toBeNull();
  });
});
