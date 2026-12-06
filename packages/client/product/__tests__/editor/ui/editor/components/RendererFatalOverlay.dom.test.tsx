import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RendererFatalOverlay } from '@/features/editor/ui/editor/components/RendererFatalOverlay';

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
      screen.getByRole('alert').classList.contains(
        '[box-shadow:var(--app-raised-shadow)]',
      ),
    ).toBe(true);
    const back = screen.getByRole('button', { name: 'Go to dashboard' });
    expect(back.parentElement?.style.marginLeft).toBe(
      'calc(12px + var(--window-controls-reserve, 77px))',
    );
    expect(screen.getByRole('alert').textContent).toContain(
      'Canvas renderer unavailable',
    );

    await user.click(back);
    expect(onBack).toHaveBeenCalledOnce();
  });
});
