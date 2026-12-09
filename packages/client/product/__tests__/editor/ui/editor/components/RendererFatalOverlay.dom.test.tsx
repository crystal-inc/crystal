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
    expect(
      screen
        .getByRole('alert')
        .classList.contains('[box-shadow:var(--app-raised-shadow)]'),
    ).toBe(true);
    const back = screen.getByRole('button', { name: 'Go to dashboard' });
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
