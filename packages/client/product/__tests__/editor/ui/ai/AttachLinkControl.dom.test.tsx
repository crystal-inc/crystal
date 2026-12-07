import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AttachLinkControl } from '@/features/editor/ui/ai/AttachLinkControl';

afterEach(cleanup);

describe('AttachLinkControl', () => {
  it('attaches a web link and keeps a refused URL described and focused until cancelling', async () => {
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

    await user.click(screen.getByRole('button', { name: 'Attach link' }));
    const field = screen.getByRole('textbox', { name: 'Link' });
    await user.type(field, 'javascript:alert(1)');
    expect(field.getAttribute('aria-describedby')).toBeNull();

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
    expect(onAttach).toHaveBeenCalledTimes(1);

    descriptionAtFocus = null;
    await user.tab();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(field);
    expect(descriptionAtFocus).toContain('Enter a valid website URL');

    const errorMessage =
      'Enter a valid website URL, such as https://example.com.';
    await user.clear(field);
    await user.type(field, 'javascript:alert(1)');
    expect(field.getAttribute('aria-invalid')).toBe('false');
    expect(field.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByText(errorMessage)).toBeNull();

    descriptionAtFocus = null;
    await user.click(screen.getByRole('button', { name: 'Attach' }));
    expect(document.activeElement).toBe(field);
    expect(descriptionAtFocus).toContain(errorMessage);
    expect(onAttach).toHaveBeenCalledTimes(1);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    const error = screen.getByText(errorMessage).closest('[aria-live]')!;
    expect(error.getAttribute('aria-live')).toBe('off');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(field.getAttribute('aria-describedby')).toBe(error.id);

    await user.clear(field);
    expect(field.getAttribute('aria-describedby')).toBeNull();
    expect(field.getAttribute('aria-invalid')).toBe('false');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Link')).toBeNull();
  });
});
