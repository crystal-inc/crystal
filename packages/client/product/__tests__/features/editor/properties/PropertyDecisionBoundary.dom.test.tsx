import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PropertyDecisionBoundary } from '@/features/editor/ui/properties/PropertyDecisionBoundary';

afterEach(cleanup);

describe('PropertyDecisionBoundary', () => {
  it('shows a control an instance controls as disabled, says why, and ignores its clicks', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <PropertyDecisionBoundary
        availability={{
          supported: true,
          decision: { enabled: false, reason: 'restricted-by-instance' },
        }}
      >
        <button type='button' onClick={onClick}>
          Toggle absolute position
        </button>
      </PropertyDecisionBoundary>,
    );

    const button = screen.getByRole('button', {
      name: 'Toggle absolute position',
    });
    expect((button as HTMLButtonElement).matches(':disabled')).toBe(true);
    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();

    const group = screen.getByRole('group');
    expect(group.getAttribute('title')).toBe(
      'Controlled by the main component',
    );
    // The group renders as `display: contents` — it paints no box, so its own
    // opacity would dim nothing. The disabled look must target its children.
    expect(group.className).toContain('[&:disabled>*]:opacity-50');
    expect(group.className).not.toMatch(/(^|\s)disabled:opacity-50/);
  });

  it('leaves an editable control untouched', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <PropertyDecisionBoundary
        availability={{ supported: true, decision: { enabled: true } }}
      >
        <button type='button' onClick={onClick}>
          Toggle absolute position
        </button>
      </PropertyDecisionBoundary>,
    );
    await user.click(
      screen.getByRole('button', { name: 'Toggle absolute position' }),
    );
    expect(onClick).toHaveBeenCalledOnce();
  });
});
