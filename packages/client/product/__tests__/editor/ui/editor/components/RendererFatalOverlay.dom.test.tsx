import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RendererFatalOverlay } from '@/features/editor/ui/editor/components/RendererFatalOverlay';
import { DASHBOARD_BACK_BUTTON_LEADING_OFFSET } from '@/shared/app-shell/controls/DashboardBackButton';

vi.mock('@/features/editor/core/hooks/useRendererStatus', () => ({
  useRendererStatus: () => ({
    kind: 'fatal',
    reason: 'render-core failed to load',
  }),
}));

afterEach(() => cleanup());

describe('RendererFatalOverlay', () => {
  it('keeps the standard editor exit available above a fatal canvas state', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();

    render(<RendererFatalOverlay onBack={onBack} />);

    expect(screen.queryByText('render-core failed to load')).toBeNull();
    // The raised card every status screen shares (7f7551374).
    expect(screen.getByRole('alert').className).toContain(
      '[box-shadow:var(--app-raised-shadow)]',
    );
    const back = screen.getByRole('button', { name: 'Go to dashboard' });
    // Past the window controls, whose width the host owns (6b230b4f6).
    expect(back.parentElement?.style.marginLeft).toBe(
      DASHBOARD_BACK_BUTTON_LEADING_OFFSET,
    );
    expect(screen.getByRole('alert').textContent).toContain(
      'Canvas renderer unavailable',
    );

    await user.click(back);
    expect(onBack).toHaveBeenCalledOnce();
  });
});
