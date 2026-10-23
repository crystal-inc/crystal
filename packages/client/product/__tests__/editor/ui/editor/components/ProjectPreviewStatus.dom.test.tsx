import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectPreviewStatus } from '@/features/editor/ui/editor/components/ProjectPreviewStatus';

afterEach(() => cleanup());

describe('ProjectPreviewStatus', () => {
  it('replaces cancellation with retry after a stopped startup', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onRetry = vi.fn();
    const { rerender } = render(
      <ProjectPreviewStatus
        name='Studio website'
        phase='starting'
        step='Starting the website'
        onCancel={onCancel}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByRole('status').textContent).toContain(
      'Starting the website',
    );
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledOnce();

    rerender(
      <ProjectPreviewStatus
        name='Studio website'
        phase='stopped'
        onCancel={onCancel}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByRole('status').textContent).toContain('Preview stopped');
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('keeps error details closed and offers the active recovery conversation', async () => {
    const user = userEvent.setup();
    const onOpenAgent = vi.fn();
    render(
      <ProjectPreviewStatus
        name='Studio website'
        phase='failed'
        error='Website service exited before it was ready.'
        recovery='running'
        onRetry={vi.fn()}
        onOpenAgent={onOpenAgent}
      />,
    );

    expect(screen.getByRole('status').textContent).toContain(
      'The agent is checking what went wrong.',
    );
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    const details = screen.getByText('Error details').closest('details');
    expect(details?.open).toBe(false);
    await user.click(screen.getByText('Error details'));
    expect(details?.open).toBe(true);
    expect(details?.textContent).toContain(
      'Website service exited before it was ready.',
    );
    await user.click(screen.getByRole('button', { name: 'Open agent' }));
    expect(onOpenAgent).toHaveBeenCalledOnce();
  });
});
