import userEvent from '@testing-library/user-event';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditorLoadingSkeleton } from '@/features/editor/templates/primary/EditorLoadingSkeleton';

afterEach(cleanup);

describe('EditorLoadingSkeleton', () => {
  it('keeps the dashboard reachable while the canvas loads', async () => {
    const onBack = vi.fn();
    render(<EditorLoadingSkeleton onBack={onBack} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Go to dashboard' }),
    );
    expect(onBack).toHaveBeenCalledOnce();
  });
  it('announces that the editor is loading', () => {
    render(<EditorLoadingSkeleton onBack={() => {}} />);

    expect(
      screen.getByRole('status', { name: 'Loading editor' }),
    ).not.toBeNull();
  });

  it.each(['titlebar', 'canvas', 'toolbar', 'inspector'])(
    'renders the %s loading region',
    (region) => {
      const { container } = render(<EditorLoadingSkeleton onBack={() => {}} />);

      expect(
        container.querySelector(`[data-editor-loading-region="${region}"]`),
      ).not.toBeNull();
    },
  );

  it('keeps the loading shell on the 42px titlebar geometry', () => {
    const { container } = render(<EditorLoadingSkeleton onBack={() => {}} />);
    const titlebar = container.querySelector(
      '[data-editor-loading-region="titlebar"]',
    );
    const canvas = container.querySelector(
      '[data-editor-loading-region="canvas"]',
    );
    const inspector = container.querySelector(
      '[data-editor-loading-region="inspector"]',
    );

    expect(titlebar?.classList.contains('h-[42px]')).toBe(true);
    expect(canvas?.classList.contains('top-[42px]')).toBe(true);
    expect(canvas?.classList.contains('rounded-t-[12px]')).toBe(true);
    expect(inspector?.classList.contains('rounded-[12px]')).toBe(true);
  });
});
