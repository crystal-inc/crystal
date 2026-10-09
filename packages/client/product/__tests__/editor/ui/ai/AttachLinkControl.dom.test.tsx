import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttachLinkControl } from '@/features/editor/ui/ai/AttachLinkControl';

afterEach(cleanup);

describe('AttachLinkControl', () => {
  it('attaches a web link, adding https for a missing scheme', async () => {
    const user = userEvent.setup();
    const onAttach = vi.fn();
    render(<AttachLinkControl onAttach={onAttach} />);
    await user.click(screen.getByRole('button', { name: 'Attach link' }));
    await user.type(screen.getByLabelText('Link'), 'stripe.com/pricing');
    await user.click(screen.getByRole('button', { name: 'Attach' }));
    expect(onAttach).toHaveBeenCalledExactlyOnceWith('https://stripe.com/pricing');
    expect(screen.getByRole('button', { name: 'Attach link' })).toBeTruthy();
  });

  it('refuses a non-web link and leaves the form open until cancelled', async () => {
    const user = userEvent.setup();
    const onAttach = vi.fn();
    render(<AttachLinkControl onAttach={onAttach} />);
    await user.click(screen.getByRole('button', { name: 'Attach link' }));
    await user.type(screen.getByLabelText('Link'), 'javascript:alert(1)');
    await user.click(screen.getByRole('button', { name: 'Attach' }));
    expect(onAttach).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Link').getAttribute('aria-invalid')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Link')).toBeNull();
  });
});
