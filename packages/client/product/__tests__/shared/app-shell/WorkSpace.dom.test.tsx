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
      <AppShell.WorkSpace aria-label='Tokens' variant={variant}>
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

    expect(screen.queryByRole('region', { name: 'Tokens' })).toBeNull();
    expect(screen.queryByText('Body')).toBeNull();
  });

  it('takes the controller width and exposes a resize handle when open', () => {
    render(<Harness open>Body</Harness>);

    const space = screen.getByRole('region', { name: 'Tokens' });

    expect(space.style.width).toBe(`${WORK_SPACE_DEFAULT_WIDTH}px`);
    expect(screen.getByText('Body')).toBeTruthy();
    const resizeHandle = screen.getByRole('separator', {
      name: 'Resize panel',
    });
    const hoverLine = resizeHandle.lastElementChild?.firstElementChild;

    expect(resizeHandle).toBeTruthy();
    expect(hoverLine).toBeInstanceOf(HTMLElement);
    expect((hoverLine as HTMLElement).style.left).toBe('calc(50% + 6px)');
  });

  it('opens at its full width at once and eases its surface in', () => {
    const { rerender } = render(<Harness open={false}>Body</Harness>);

    rerender(<Harness open>Body</Harness>);

    const space = screen.getByRole('region', { name: 'Tokens' });
    const surface = screen.getByText('Body');
    const clip = space.querySelector<HTMLElement>(
      '[data-app-shell-work-space-clip]',
    );
    const resizeHandle = screen.getByRole('separator', {
      name: 'Resize panel',
    });

    // The width is never animated: the canvas beside it (and its native
    // output) is resized once, not on every frame of a reveal.
    expect(space.style.width).toBe('420px');
    expect(space.getAnimations?.() ?? []).toHaveLength(0);
    expect(space.classList.contains('overflow-hidden')).toBe(false);
    expect(clip?.classList.contains('overflow-hidden')).toBe(true);
    // Only what it holds eases in.
    expect(clip?.classList.contains('app-shell-panel-content-enter')).toBe(true);
    expect(resizeHandle.parentElement).toBe(space);
    expect(surface.style.width).toBe('402px');
  });

  it('takes input, unlike the canvas surface it sits beside', () => {
    render(<Harness open>Body</Harness>);

    const space = screen.getByRole('region', { name: 'Tokens' });

    expect(space.classList.contains('pointer-events-auto')).toBe(true);
  });

  it('frames itself by default, and never catches the pointer doing it', () => {
    render(<Harness open>Body</Harness>);

    const space = screen.getByRole('region', { name: 'Tokens' });
    const border = space.querySelector<HTMLElement>(
      '[data-app-shell-work-space-border]',
    );

    // The default variant draws a frame — the counterpart of `flush`, which
    // does not. It is decoration laid OVER the content, so it must let clicks
    // through to whatever it covers.
    expect(border).not.toBeNull();
    expect(border?.classList.contains('pointer-events-none')).toBe(true);
  });

  it('fills the whole panel without a frame in the flush variant', () => {
    render(
      <Harness open variant='flush'>
        Chat body
      </Harness>,
    );

    const space = screen.getByRole('region', { name: 'Tokens' });
    const surface = screen.getByText('Chat body');

    expect(surface.style.top).toBe('0px');
    expect(surface.style.right).toBe('0px');
    expect(surface.style.bottom).toBe('0px');
    expect(surface.style.width).toBe(`${WORK_SPACE_DEFAULT_WIDTH}px`);
    expect(surface.style.left).toBe('0px');
    expect(surface.style.borderRadius).toBe('0px');
    expect(
      space.querySelector('[data-app-shell-work-space-border]'),
    ).toBeNull();
  });
});
