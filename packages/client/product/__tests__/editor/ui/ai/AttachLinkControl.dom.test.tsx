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
    expect(
      screen.getByRole('dialog', { name: 'Attach a reference link' }),
    ).toBeTruthy();
    await user.type(screen.getByLabelText('Link'), 'stripe.com/pricing');
    await user.click(screen.getByRole('button', { name: 'Attach' }));
    expect(onAttach).toHaveBeenCalledExactlyOnceWith(
      'https://stripe.com/pricing',
    );
    expect(screen.getByRole('button', { name: 'Attach link' })).toBeTruthy();
  });

  it('refuses a non-web link and leaves the form open until cancelled', async () => {
    const user = userEvent.setup();
    const onAttach = vi.fn();
    render(<AttachLinkControl onAttach={onAttach} />);
    await user.click(screen.getByRole('button', { name: 'Attach link' }));
    await user.type(screen.getByLabelText('Link'), 'javascript:alert(1)');
    await user.click(screen.getByRole('button', { name: 'Attach' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Link'));
    expect(onAttach).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Link').getAttribute('aria-invalid')).toBe(
      'true',
    );
    const error = screen
      .getByText('Enter a valid website URL, such as https://example.com.')
      .closest('[aria-live]')!;
    expect(error.getAttribute('aria-live')).toBe('off');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(error.textContent).toContain('Enter a valid website URL');
    expect(screen.getByLabelText('Link').getAttribute('aria-describedby')).toBe(
      error.id,
    );
    await user.clear(screen.getByLabelText('Link'));
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Link')).toBeNull();
  });

  it('returns keyboard submit focus to the refused link with its description ready', async () => {
    const user = userEvent.setup();
    const onAttach = vi.fn();
    render(<AttachLinkControl onAttach={onAttach} />);
    await user.click(screen.getByRole('button', { name: 'Attach link' }));
    const field = screen.getByRole('textbox', { name: 'Link' });
    await user.type(field, 'javascript:alert(1)');
    let descriptionAtFocus: string | null = null;
    field.addEventListener('focus', () => {
      const descriptionId = field.getAttribute('aria-describedby');
      descriptionAtFocus = descriptionId
        ? (document.getElementById(descriptionId)?.textContent ?? null)
        : null;
    });
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Attach' }),
    );
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(field);
    expect(descriptionAtFocus).toContain('Enter a valid website URL');
    expect(screen.getByDisplayValue('javascript:alert(1)')).toBe(field);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onAttach).not.toHaveBeenCalled();

    descriptionAtFocus = null;
    await user.tab();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(field);
    expect(descriptionAtFocus).toContain('Enter a valid website URL');
  });
});
