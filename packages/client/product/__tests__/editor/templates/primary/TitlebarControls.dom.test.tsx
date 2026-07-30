import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { TitlebarControls } from '@/features/editor/templates/primary/shell/TitlebarControls';
import { AppShell } from '@/shared/app-shell';

const back = vi.fn();
const forward = vi.fn();

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

function ControlsHarness({ position }: { position: 'absolute' | 'fixed' }) {
  const [collapsed, setCollapsed] = useState(false);

  return (
    <AppShell.Provider
      state={{ leftCollapsed: collapsed, rightCollapsed: false }}
      actions={{
        toggleLeft: () => setCollapsed((value) => !value),
        toggleRight: () => undefined,
        back,
        forward,
      }}
      meta={{}}
    >
      <TitlebarControls position={position} />
    </AppShell.Provider>
  );
}

function renderControls(position: 'absolute' | 'fixed' = 'absolute') {
  return render(<ControlsHarness position={position} />);
}

describe('TitlebarControls', () => {
  it('routes history through the host instead of window.history', async () => {
    const user = userEvent.setup();
    const historyBack = vi.spyOn(window.history, 'back');
    const historyForward = vi.spyOn(window.history, 'forward');
    renderControls();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: 'Forward' }));

    expect(back).toHaveBeenCalledTimes(1);
    expect(forward).toHaveBeenCalledTimes(1);
    // The host owns the history stack (browser vs. Tauri webview) — product
    // code must never reach for `window.history` directly.
    expect(historyBack).not.toHaveBeenCalled();
    expect(historyForward).not.toHaveBeenCalled();
  });

  it('labels the sidebar toggle from the collapse state', async () => {
    const user = userEvent.setup();
    renderControls();

    await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));

    expect(screen.getByRole('button', { name: 'Show sidebar' })).toBeTruthy();
  });

  it.each(['absolute', 'fixed'] as const)(
    'keeps controls accessible and interactive in the %s shell placement',
    async (position) => {
      const user = userEvent.setup();
      renderControls(position);

      expect(
        screen.getByRole('toolbar', { name: 'Window navigation' }),
      ).toBeTruthy();

      await user.click(screen.getByRole('button', { name: 'Hide sidebar' }));
      await user.click(screen.getByRole('button', { name: 'Back' }));
      await user.click(screen.getByRole('button', { name: 'Forward' }));

      expect(screen.getByRole('button', { name: 'Show sidebar' })).toBeTruthy();
      expect(back).toHaveBeenCalledOnce();
      expect(forward).toHaveBeenCalledOnce();
    },
  );
});
